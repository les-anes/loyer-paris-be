import { Effect, Layer, Schedule } from 'effect'
import { FileExpirationReminder } from '@cronjobs/city-config/file-expiration-reminder'
import { NameAndShameStory } from '@cronjobs/instagram/name-and-shame-story'
import { HealthCheck } from '@cronjobs/system-health/health-check'

const TIMEZONE = 'Europe/Paris'

export interface Job {
  readonly name: string
  readonly expr: string
  readonly run: () => Promise<unknown>
}

export const jobs: ReadonlyArray<Job> = [
  {
    name: 'NameAndShameStory',
    expr: '30 20 * * *',
    run: () => new NameAndShameStory().call(),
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

/** Une fibre par job, liée au scope du layer : un échec est loggué, jamais fatal. */
export const runJob = (job: Job) =>
  Effect.tryPromise(job.run).pipe(
    Effect.catch((e) => Effect.logError(`cron ${job.name} failed`, e)),
    Effect.schedule(Schedule.cron(job.expr, TIMEZONE)),
  )

export const CronLive = Layer.effectDiscard(
  Effect.forEach(jobs, (j) => Effect.forkScoped(runJob(j)), { discard: true }),
)
