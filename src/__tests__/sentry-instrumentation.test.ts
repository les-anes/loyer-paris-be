import type { AddressInfo } from 'node:net'
import * as Sentry from '@sentry/node'

// LPB-9 (review F1/F2) : Sentry.init DOIT précéder le chargement d'express
// pour que l'intégration express (canaux de diagnostic) soit active.
// On imite le préchargement `--import ./src/instrument.ts` : init d'abord,
// puis import dynamique d'express.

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

const items = () =>
  sent.flatMap(([, envelopeItems]) =>
    envelopeItems.map(([header, payload]) => ({
      type: (header as { type?: string }).type,
      payload: JSON.stringify(payload),
    })),
  )

const payloads = () => items().map((item) => item.payload)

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
})

describe('Sentry v10+ — instrumentation préchargée avant express', () => {
  it('nomme la transaction d’après la route (source=route) et expose lastEventId() pour le lien Slack', async () => {
    // express chargé APRÈS Sentry.init, comme avec `node --import instrument.js`
    const express = (await import('express')).default
    const app = express()
    app.get('/boom', () => {
      throw new Error('Gateway timeout')
    })

    let seen: { lastEventId?: string; resSentry?: unknown } = {}
    app.use(
      (
        err: Error,
        req: unknown,
        res: {
          status: (n: number) => { json: (b: unknown) => void }
          sentry?: string
        },
        _next: (e?: unknown) => void,
      ) => {
        // F2 : avec express instrumenté, res.sentry n'est PAS posé par le
        // gestionnaire déprécié ; l'ID vient de Sentry.lastEventId().
        seen = { lastEventId: Sentry.lastEventId(), resSentry: res.sentry }
        res.status(500).json({ error: err.message })
      },
    )

    const server = app.listen(0)
    await new Promise((resolve) => server.once('listening', resolve))
    const { port } = server.address() as AddressInfo

    const res = await fetch(`http://127.0.0.1:${port}/boom`)
    expect(res.status).toBe(500)

    await Sentry.flush(2000)
    server.close()

    // F1 : la transaction (envoyée comme item "span" en v11) porte la route :
    // http.route renseigné et nom de segment "GET /boom" avec source=route
    // (avec un init après express, on aurait "GET" source=url, sans http.route)
    const span = items().find((item) => item.type === 'span')
    expect(span).toBeDefined()
    expect(span?.payload).toContain('http.route')
    expect(span?.payload).toContain('"GET /boom"')
    expect(span?.payload).toContain(
      '"sentry.segment.name.source":{"value":"route"',
    )

    // F2 : l'erreur est capturée par l'intégration express (res.sentry NON posé
    // par le gestionnaire déprécié) et Sentry.lastEventId() dans le gestionnaire
    // d'erreur maison retourne l'ID de cet événement
    expect(seen.resSentry).toBeUndefined()
    expect(seen.lastEventId).toMatch(/^[0-9a-f]{32}$/)
    const errorEnvelope = sent.find(
      ([headers]) => (headers as { event_id?: string }).event_id,
    )
    const errorHeaders = errorEnvelope?.[0] as { event_id?: string } | undefined
    expect(errorHeaders?.event_id).toBe(seen.lastEventId)
    expect(payloads().join('\n')).toContain('Gateway timeout')
  })
})
