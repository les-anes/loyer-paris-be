import { Effect, Layer, Schedule } from 'effect'
import * as Sentry from '@sentry/node'
import { FileExpirationReminder } from '@cronjobs/city-config/file-expiration-reminder'
import { NameAndShameStory } from '@cronjobs/instagram/name-and-shame-story'
import { HealthCheck } from '@cronjobs/system-health/health-check'

const TIMEZONE = 'Europe/Paris'

export interface Job {
  readonly name: string
  readonly expr: string
  readonly run: () => Promise<unknown>
  /** Remontée Sentry à chaque échec (comme avant pour NameAndShameStory). */
  readonly sentry?: boolean
}

export const jobs: ReadonlyArray<Job> = [
  {
    name: 'NameAndShameStory',
    expr: '30 20 * * *',
    run: () => new NameAndShameStory().call(),
    sentry: true,
  },
  {
    name: 'HealthCheck',
    expr: '0 20 * * *',
    run: () => new HealthCheck().call(),
  },
  {
    name: 'FileExpirationReminder',
    expr: '0 20 * * *',
    run: () => new FileExpirationReminder().call(),
  },
]

/** Une fibre par job, liée au scope du layer : un échec est loggué (et remonté
 * à Sentry si `job.sentry`), jamais fatal. */
export const runJob = (job: Job) =>
  Effect.tryPromise(job.run).pipe(
    Effect.catch((e) =>
      Effect.all(
        [
          job.sentry
            ? Effect.sync(() => Sentry.captureException(e))
            : Effect.void,
          Effect.logError(`cron ${job.name} failed`, e),
        ],
        { discard: true },
      ),
    ),
    Effect.schedule(Schedule.cron(job.expr, TIMEZONE)),
  )

export const CronLive = Layer.effectDiscard(
  Effect.forEach(jobs, (j) => Effect.forkScoped(runJob(j)), { discard: true }),
)
