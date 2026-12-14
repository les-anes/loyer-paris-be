import { Effect, Exit, Layer } from 'effect'
import { Ad } from '@interfaces/ad'
import { DigService } from '@services/diggers/dig'
import { closeDbConnections } from '@test-utils/website-test-harness'
import { AdRejected } from '../errors'
import { Notifier, Rents } from '../services'
import { analyse } from '../website'

afterAll(closeDbConnections)
afterEach(() => vi.restoreAllMocks())

const AD = {
  id: '42',
  cityLabel: 'paris',
  description: '',
  price: 1000,
  surface: 30,
} as Ad
const body = { id: '42', platform: 'p', url: 'https://x.fr/a?q=1', data: '{}' }

/** Seams Rents/Notifier factices : on observe ce qui sort, pas comment. */
const fakes = () => {
  const saveIncomplete = vi.fn(() => Effect.void)
  const send = vi.fn(() => Effect.void)
  const layer = Layer.mergeAll(
    Layer.succeed(Rents, Rents.of({ save: () => Effect.void, saveIncomplete })),
    Layer.succeed(Notifier, Notifier.of({ send })),
  )
  const run = (mapping: () => Promise<Ad>) =>
    Effect.runPromiseExit(
      analyse('pap', body, mapping).pipe(Effect.provide(layer)),
    )
  return { run, saveIncomplete, send }
}

const failure = (exit: Exit.Exit<unknown, unknown>) => {
  if (!Exit.isFailure(exit)) throw new Error('expected failure')
  return exit.cause.reasons.map((r) => (r as { error?: unknown }).error)[0]
}

describe('analyse — rejets typés', () => {
  it('mapping minimal : 400, rien n’est persisté', async () => {
    const t = fakes()
    const exit = await t.run(() =>
      Promise.reject({ error: 'minimal', msg: 'no more data' }),
    )
    expect(failure(exit)).toMatchObject({
      _tag: 'AdRejected',
      status: 400,
      code: 'minimal',
    })
    expect(t.saveIncomplete).not.toHaveBeenCalled()
  })

  it('colocation : 400, annonce incomplète persistée avec sa ville et son URL nettoyée', async () => {
    vi.spyOn(DigService.prototype, 'digInAd').mockResolvedValue({
      colocation: true,
    } as never)
    const t = fakes()
    const exit = await t.run(async () => AD)
    expect(failure(exit)).toBeInstanceOf(AdRejected)
    expect(t.saveIncomplete).toHaveBeenCalledWith(
      { id: '42', website: 'pap', url: 'https://x.fr/a', city: 'paris' },
      expect.objectContaining({ code: 'colocation', status: 400 }),
    )
  })

  it('ville inconnue : alerte #bad-location et annonce incomplète', async () => {
    const t = fakes()
    await t.run(async () => ({ ...AD, cityLabel: 'zorglub' }))
    expect(t.send).toHaveBeenCalledWith(
      '#bad-location',
      expect.stringContaining('pap'),
    )
    expect(t.saveIncomplete).toHaveBeenCalledTimes(1)
  })

  it('panne inattendue : Unexpected, pas d’annonce incomplète', async () => {
    vi.spyOn(DigService.prototype, 'digInAd').mockRejectedValue(
      new TypeError('boom'),
    )
    const t = fakes()
    const exit = await t.run(async () => AD)
    expect(failure(exit)).toMatchObject({ _tag: 'Unexpected' })
    expect(t.saveIncomplete).not.toHaveBeenCalled()
  })
})
