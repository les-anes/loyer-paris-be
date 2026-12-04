import { Effect, Schema } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { Pap } from '@services/websites/pap/pap'
import { Notifier } from './services'
import { analyse } from './website'

const Body = Schema.Struct({
  id: Schema.String,
  platform: Schema.String,
  url: Schema.String,
  data: Schema.String,
  noMoreData: Schema.optional(Schema.Boolean),
})

/** Pont mapping : la logique de scraping de Pap reste inchangée (Promise). */
export const analysePap = (body: typeof Body.Type) =>
  analyse('pap', body, () => new Pap(null, { body }).mapping())

/** HTTP mince : décoder, appeler, traduire les erreurs typées en réponses. */
export const PapRoute = HttpRouter.add(
  'POST',
  '/pap/data/v2',
  Effect.gen(function* () {
    const body = yield* HttpServerRequest.schemaBodyJson(Body)
    return yield* analysePap(body).pipe(
      Effect.flatMap(HttpServerResponse.json),
      Effect.catchTag('AdRejected', (e) =>
        HttpServerResponse.json(e, { status: e.status }),
      ),
      Effect.catchTag('Unexpected', (e) =>
        Effect.gen(function* () {
          const notifier = yield* Notifier
          yield* notifier.send(
            '#errors',
            `Error 500 ${e.operation}: ${String(e.cause)}`,
          )
          return HttpServerResponse.empty({ status: 500 })
        }),
      ),
    )
  }),
)
