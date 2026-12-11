import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import * as Sentry from '@sentry/node'
import { runJob } from '../cron'

vi.mock('@sentry/node', () => ({ captureException: vi.fn() }))

const run = (job: Parameters<typeof runJob>[0], hours: number) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(runJob(job))
      yield* TestClock.adjust(`${hours} hours`)
      yield* Fiber.interrupt(fiber)
    }).pipe(Effect.provide(TestClock.layer())),
  )

describe('runJob — cron Europe/Paris', () => {
  // TestClock démarre à 1970-01-01T00:00Z ; Paris = UTC+1 → 20:00 locale = 19:00Z.
  it('n’exécute rien avant l’heure', async () => {
    const task = vi.fn().mockResolvedValue(undefined)
    await run({ name: 't', expr: '0 20 * * *', run: task }, 18)
    expect(task).not.toHaveBeenCalled()
  })

  it('exécute à l’heure, puis le lendemain', async () => {
    const task = vi.fn().mockResolvedValue(undefined)
    await run({ name: 't', expr: '0 20 * * *', run: task }, 19)
    expect(task).toHaveBeenCalledTimes(1)
    await run({ name: 't', expr: '0 20 * * *', run: task }, 43)
    expect(task).toHaveBeenCalledTimes(3)
  })

  it('un échec est absorbé : le job reste planifié', async () => {
    const task = vi.fn().mockRejectedValue(new Error('slack down'))
    await run({ name: 't', expr: '0 20 * * *', run: task }, 43)
    expect(task).toHaveBeenCalledTimes(2)
  })

  it('remonte chaque échec à Sentry quand job.sentry est vrai', async () => {
    vi.mocked(Sentry.captureException).mockClear()
    const task = vi.fn().mockRejectedValue(new Error('instagram down'))
    await run({ name: 't', expr: '0 20 * * *', run: task, sentry: true }, 43)
    expect(task).toHaveBeenCalledTimes(2)
    expect(Sentry.captureException).toHaveBeenCalledTimes(2)
    expect(vi.mocked(Sentry.captureException).mock.calls[0][0]).toBeInstanceOf(
      Error,
    )
  })

  it('ne remonte pas à Sentry sans job.sentry', async () => {
    vi.mocked(Sentry.captureException).mockClear()
    const task = vi.fn().mockRejectedValue(new Error('boom'))
    await run({ name: 't', expr: '0 20 * * *', run: task }, 43)
    expect(task).toHaveBeenCalledTimes(2)
    expect(Sentry.captureException).not.toHaveBeenCalled()
  })
})
