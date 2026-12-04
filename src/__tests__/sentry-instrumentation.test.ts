import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as Sentry from '@sentry/node'
import { Effect, Layer } from 'effect'
import type { Mock } from 'vitest'
import { DigService } from '@services/diggers/dig'
import { extractAd } from '@services/extraction/extract-ad'
import { closeDbConnections } from '@test-utils/website-test-harness'
import { dataV2 } from '@core/routes'
import { Notifier, Rents } from '@core/services'

// LPB-15 : l'entrée unique est src/core/server.ts (Effect HttpRouter sur
// node:http). Deux garanties Sentry restent à vérifier au niveau de l'app :
// 1) le préchargement `--import ./src/instrument.ts` (dev) / `./build/instrument.js`
//    (prod) est bien câblé dans les scripts, AVANT le module serveur ;
// 2) le gestionnaire 5xx de src/core/routes.ts publie sur Slack un lien Sentry
//    bâti sur Sentry.lastEventId().

vi.mock('@services/extraction/extract-ad')
const mockExtractAd = extractAd as Mock

type Envelope = [
  Record<string, unknown>,
  Array<[Record<string, unknown>, unknown]>,
]
const sent: Envelope[] = []
const capturingTransport = () => ({
  send: async (envelope: Envelope) => {
    sent.push(envelope)
    return { statusCode: 200 }
  },
  flush: async () => true,
})

beforeAll(() => {
  Sentry.init({
    dsn: 'http://abc@127.0.0.1:9999/1',
    environment: 'test',
    tracesSampleRate: 1.0,
    transport: capturingTransport,
  })
})
afterAll(async () => {
  await Sentry.flush(2000)
  await Sentry.close(2000)
  await closeDbConnections()
})
afterEach(() => vi.restoreAllMocks())

const pkg = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../package.json', import.meta.url)),
    'utf8',
  ),
) as { scripts: Record<string, string> }

describe('Sentry — préchargé via --import ./src/instrument.ts (entrée src/core)', () => {
  it('dev et prod préchargent instrument.ts avant le serveur core', () => {
    expect(pkg.scripts.dev).toContain('--import ./src/instrument.ts')
    expect(pkg.scripts.dev).toContain('src/core/server.ts')
    expect(pkg.scripts.prod).toContain('--import ./build/instrument.js')
    expect(pkg.scripts.prod).toContain('build/core/server.js')
    // le précharge précède le module serveur dans la commande
    expect(pkg.scripts.dev.indexOf('--import')).toBeLessThan(
      pkg.scripts.dev.indexOf('src/core/server.ts'),
    )
    expect(pkg.scripts.prod.indexOf('--import')).toBeLessThan(
      pkg.scripts.prod.indexOf('build/core/server.js'),
    )
  })

  it('le gestionnaire 5xx de src/core publie un lien Sentry via lastEventId()', async () => {
    mockExtractAd.mockResolvedValue({
      id: '',
      cityLabel: 'paris 11e (75011)',
      description: 'x',
      price: 1200,
      surface: 45,
    })
    vi.spyOn(DigService.prototype, 'digInAd').mockRejectedValue(
      new TypeError('boom'),
    )
    const send = vi.fn(() => Effect.void)
    const layer = Layer.mergeAll(
      Layer.succeed(
        Rents,
        Rents.of({
          save: vi.fn(() => Effect.void),
          saveIncomplete: vi.fn(() => Effect.void),
        }),
      ),
      Layer.succeed(Notifier, Notifier.of({ send })),
    )

    const res = await Effect.runPromise(
      dataV2('pap', {
        id: '42',
        platform: 'chrome',
        url: 'https://www.pap.fr/annonce/42',
        data: JSON.stringify('<html><body>Annonce pap</body></html>'),
      }).pipe(Effect.provide(layer)) as Effect.Effect<unknown, never>,
    )

    expect((res as { status: number }).status).toBe(500)
    await Sentry.flush(2000)

    const lastId = Sentry.lastEventId()
    expect(lastId).toMatch(/^[0-9a-f]{32}$/)

    expect(send).toHaveBeenCalledTimes(1)
    const [channel, message] = send.mock.calls[0] as [string, string]
    expect(channel).toBe('#errors')
    expect(message).toContain('Error 500')
    expect(message).toContain(`sentry.io/issues/?query=${lastId}`)

    const errorEnvelope = sent.find(
      ([headers]) => (headers as { event_id?: string }).event_id,
    )
    if (!errorEnvelope) throw new Error('no error envelope captured')
    const errorHeaders = errorEnvelope[0] as { event_id?: string }
    expect(errorHeaders.event_id).toBe(lastId)
  })
})
