import { createServer } from 'node:http'
import { Config, Effect, Layer } from 'effect'
import { HttpRouter } from 'effect/http'
import { NodeHttpServer, NodeRuntime } from '@effect/platform-node'
import { ensureIndexes } from '@db/db'
import { AppConfig, ConfigLive } from './config'
import { CronLive } from './cron'
import { InstagramStoryRoute, SitesRoute } from './routes'
import { LegacyRoutes } from './legacy-routes'
import { GeocoderLayer } from './runtime'
import { Notifier, Rents } from './services'

const Routes = Layer.mergeAll(
  SitesRoute,
  InstagramStoryRoute,
  LegacyRoutes,
  HttpRouter.cors({ allowedHeaders: ['content-type'] }),
)

const Http = Layer.unwrap(
  Effect.map(AppConfig, ({ port }) =>
    HttpRouter.serve(Routes).pipe(
      Layer.provide(NodeHttpServer.layer(createServer, { port })),
    ),
  ),
)

// Les crons ne tournent qu'en prod, comme avant (CURRENT_ENV === 'prod').
const Cron = Layer.unwrap(
  Effect.map(
    Config.String('CURRENT_ENV').pipe(Config.withDefault('dev')),
    (env) => (env === 'prod' ? CronLive : Layer.empty),
  ),
)

const Server = Layer.mergeAll(Http, Cron).pipe(
  Layer.provide([GeocoderLayer, Rents.layer, Notifier.layer]),
  Layer.provide(ConfigLive),
)

/**
 * Index Mongo créés au démarrage en prod (l'ancien autoIndex de mongoose,
 * idempotent). En dev/local on n'essaie pas : le compte Mongo peut être en
 * lecture seule. Un échec n'est pas fatal — loggué, le serveur démarre quand
 * même (les index doivent déjà exister en prod depuis le déploiement).
 */
const ensureIndexesAtBoot = Effect.gen(function* () {
  if (process.env.CURRENT_ENV !== 'prod') return
  yield* Effect.tryPromise({
    try: () => ensureIndexes(),
    catch: (error) => error,
  }).pipe(
    Effect.catch((error) =>
      Effect.logError('MongoDB :: index creation failed', error),
    ),
  )
})

NodeRuntime.runMain(
  Effect.gen(function* () {
    yield* ensureIndexesAtBoot
    yield* Layer.launch(Server)
  }),
)
