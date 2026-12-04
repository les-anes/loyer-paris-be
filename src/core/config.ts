import { Config, ConfigProvider, Effect, Layer } from 'effect'
import { NodeServices } from '@effect/platform-node'

/** Remplace dotenv + process.env.* : un seul endroit, typé, avec défauts. */
export const AppConfig = Config.all({
  port: Config.Int('PORT').pipe(Config.withDefault(3000)),
  geocoderUrl: Config.String('GEOCODER_URL').pipe(
    Config.withDefault('https://data.geopf.fr/geocodage/completion/'),
  ),
})

/** .env lu par ConfigProvider (≈ dotenv.config()). Absent → process.env seul. */
export const ConfigLive = ConfigProvider.layerAdd(
  ConfigProvider.fromDotEnv({ path: '.env' }).pipe(
    Effect.catch(() => Effect.succeed(ConfigProvider.fromEnv())),
  ),
).pipe(Layer.provide(NodeServices.layer))
