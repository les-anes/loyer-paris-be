import * as Sentry from '@sentry/node'
import { Effect, Layer, Schema } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { Body } from '@interfaces/scrap-mapping'
import { getLatestInstagramStoryImage } from '@services/instagram-story-image'
import { Analyse } from './analyse'
import { AdRejected } from './errors'
import { siteFromSlug } from './registry'
import { Notifier, Rents } from './services'

const RequestBody = Schema.Struct({
  // Tous les champs optionnels : l'ancien Express ne validait rien, les rejets
  // métier (ex. {id, noMoreData:true} sans data → 400 {error:'minimal', ...})
  // venaient de Website.mapping(), pas du parsing.
  id: Schema.optional(Schema.String),
  platform: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  data: Schema.optional(Schema.String),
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

/** POST /:site/data/v2 — testable sans serveur : (slug, body) → réponse HTTP. */
export const dataV2 = (
  slug: string,
  body: typeof RequestBody.Type,
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  Rents | Notifier
> => {
  const site = siteFromSlug(slug)
  if (!site) {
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
  slug: string,
): Effect.Effect<HttpServerResponse.HttpServerResponse> =>
  Effect.succeed(
    siteFromSlug(slug)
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

/**
 * GET /instagram-story/latest.jpg — servait l'image de la Story du jour,
 * consommée par Meta via INSTAGRAM_STORY_IMAGE_URL (cron NameAndShameStory).
 * 404 tant qu'aucune image n'a été produite, image/jpeg + no-store sinon.
 */
export const InstagramStoryRoute = HttpRouter.add(
  'GET',
  '/instagram-story/latest.jpg',
  Effect.sync(() => {
    const image = getLatestInstagramStoryImage()
    return image
      ? HttpServerResponse.uint8Array(new Uint8Array(image), {
          contentType: 'image/jpeg',
          headers: { 'Cache-Control': 'no-store' },
        })
      : HttpServerResponse.text('Not Found', { status: 404 })
  }),
)
