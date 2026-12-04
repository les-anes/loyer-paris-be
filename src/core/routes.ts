import * as Sentry from '@sentry/node'
import { Effect, Layer, Schema } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { Body } from '@interfaces/scrap-mapping'
import { Analyse } from './analyse'
import { AdRejected } from './errors'
import { isSite } from './registry'
import { Notifier, Rents } from './services'

const RequestBody = Schema.Struct({
  // id optionnel : l'ancien handler répondait 400 {error:'minimal', ...} quand
  // l'extension n'en envoyait pas (le schéma ne doit pas court-circuiter ce rejet).
  id: Schema.optional(Schema.String),
  platform: Schema.String,
  url: Schema.String,
  data: Schema.String,
  noMoreData: Schema.optional(Schema.Boolean),
})

/**
 * Corps JSON historique d'un rejet 4xx : l'ancien handler faisait
 * `res.status(status).json(error)` avec l'objet jeté
 * ({error, msg, isIncompleteAd?, incompleteAd?}).
 */
const rejectedBody = (e: AdRejected) => ({
  error: e.code,
  msg: e.msg,
  ...(e.incomplete ? { isIncompleteAd: true } : {}),
  ...(e.incompleteAd ? { incompleteAd: e.incompleteAd } : {}),
})

/** POST /:site/data/v2 — testable sans serveur : (site, body) → réponse HTTP. */
export const dataV2 = (
  site: string,
  body: typeof RequestBody.Type,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  Rents | Notifier
> => {
  if (!isSite(site)) {
    return Effect.succeed(HttpServerResponse.text('Not Found', { status: 404 }))
  }
  return Analyse.run(site, body as Body).pipe(
    Effect.map((ad) => HttpServerResponse.jsonUnsafe(ad)),
    Effect.catchTag('AdRejected', (e) =>
      Effect.succeed(
        HttpServerResponse.jsonUnsafe(rejectedBody(e), { status: e.status }),
      ),
    ),
    Effect.catchTag('Unexpected', (e) =>
      Effect.gen(function* () {
        Sentry.captureException(e.cause)
        const notifier = yield* Notifier
        yield* notifier.send(
          '#errors',
          `Error 500 ${e.operation}: ${String(e.cause)}` +
            ` (https://encadrement-loyers.sentry.io/issues/?query=${Sentry.lastEventId()})`,
        )
        return HttpServerResponse.empty({ status: 500 })
      }),
    ),
  )
}

/** POST /:site/data — déprécié : 410 'deprecated', comme les contrôleurs v1. */
export const dataDeprecated = (
  site: string,
): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  Effect.succeed(
    isSite(site)
      ? HttpServerResponse.text('deprecated', { status: 410 })
      : HttpServerResponse.text('Not Found', { status: 404 }),
  )

/** Une seule route par version : le site est un paramètre, plus de 16 routeurs. */
export const SitesRoute = Layer.mergeAll(
  HttpRouter.add(
    'POST',
    '/:site/data/v2',
    Effect.gen(function* () {
      const { site } = yield* HttpRouter.params
      const body = yield* HttpServerRequest.schemaBodyJson(RequestBody).pipe(
        Effect.orElseSucceed(() => null),
      )
      if (!body) return HttpServerResponse.empty({ status: 400 })
      return yield* dataV2(site, body)
    }),
  ),
  HttpRouter.add(
    'POST',
    '/:site/data',
    Effect.gen(function* () {
      const { site } = yield* HttpRouter.params
      return yield* dataDeprecated(site)
    }),
  ),
)
