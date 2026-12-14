import { CronLive } from '@core/cron'
import { Effect, Layer } from 'effect'

export class CronJobsService {
  watch() {
    // Une fibre par job via le layer Schedule.cron de src/core/cron.ts
    // (Europe/Paris, échec loggué jamais fatal) — remplace node-cron.
    Effect.runFork(Layer.launch(CronLive))
  }
}
