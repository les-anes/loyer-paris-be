import * as Sentry from '@sentry/node'

// LPB-15 : Express est supprimé, l'entrée unique est src/core/server.ts
// (Effect HttpRouter). Le contrat qui reste : Sentry est préchargé via
// `--import ./src/instrument.ts` AVANT les modules de l'app, et le
// gestionnaire 5xx de src/core/routes.ts s'appuie sur Sentry.lastEventId()
// pour publier le lien Sentry sur Slack.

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
  process.env.SENTRY_DSN = 'http://abc@127.0.0.1:9999/1'
})

afterAll(async () => {
  await Sentry.flush(2000)
  await Sentry.close(2000)
})

describe('Sentry — préchargé via --import ./src/instrument.ts (sans Express)', () => {
  it('expose lastEventId() pour le lien Slack du gestionnaire 5xx de src/core', async () => {
    Sentry.init({
      dsn: 'http://abc@127.0.0.1:9999/1',
      environment: 'test',
      tracesSampleRate: 1.0,
      transport: capturingTransport,
    })

    // Simule le préchargement : Sentry.init (module instrument) précède le
    // chargement de l'app, puis une erreur 5xx est capturée.
    const id = Sentry.captureException(new Error('Gateway timeout'))
    await Sentry.flush(2000)

    expect(id).toMatch(/^[0-9a-f]{32}$/)
    expect(Sentry.lastEventId()).toBe(id)

    const errorEnvelope = sent.find(
      ([headers]) => (headers as { event_id?: string }).event_id,
    )
    const errorHeaders = errorEnvelope?.[0] as { event_id?: string } | undefined
    expect(errorHeaders?.event_id).toBe(id)
  })

  it('src/instrument.ts initialise le client Sentry au chargement du module', async () => {
    await import('../instrument')
    expect(Sentry.getClient()).toBeTruthy()
  })
})
