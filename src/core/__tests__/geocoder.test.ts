import { Effect, Fiber, Layer } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { TestClock } from 'effect/testing'
import { ConfigProvider } from 'effect'
import { Geocoder } from '../geocoder'

const geopf = (
  results: unknown[] = [
    {
      x: 653561.11,
      y: 6863009.07,
      city: 'Paris',
      zipcode: '75011',
      street: 'Boulevard Voltaire',
      fulltext: '16 Boulevard Voltaire 75011 Paris',
    },
  ],
) => ({ status: 'OK', results })

/** HttpClient factice : rejoue les réponses dans l'ordre, compte les appels. */
const setup = (responses: Array<{ status: number; body?: unknown }>) => {
  let calls = 0
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const r = responses[Math.min(calls++, responses.length - 1)]
      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(r.body ?? {}), { status: r.status }),
      )
    }),
  )
  const layer = Geocoder.layer.pipe(
    Layer.provide(Layer.succeed(HttpClient.HttpClient, client)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
    Layer.provideMerge(TestClock.layer()),
  )
  const complete = (q: string) => Geocoder.use((g) => g.complete('paris', q))
  return { complete, calls: () => calls, layer }
}

type T = ReturnType<typeof setup>
const run = <A, E>(
  t: T,
  e: Effect.Effect<A, E, Geocoder | TestClock.TestClock>,
) => Effect.runPromise(e.pipe(Effect.provide(t.layer)) as Effect.Effect<A, E>)

describe('Geocoder.complete — contrat', () => {
  it('n’appelle pas l’API pour une requête trop courte', async () => {
    const t = setup([{ status: 200, body: geopf() }])
    await expect(run(t, t.complete('rue'))).resolves.toEqual([])
    expect(t.calls()).toBe(0)
  })

  it('traduit la réponse geopf en item interne', async () => {
    const t = setup([{ status: 200, body: geopf() }])
    const [item] = await run(t, t.complete('16 boulevard voltaire'))
    expect(item.properties).toMatchObject({
      housenumber: '16',
      name: '16 Boulevard Voltaire',
      id: '75056_Boulevard_Voltaire_16',
      postcode: '75011',
      citycode: '75056',
    })
  })

  it('renvoie [] quand la réponse est méconnaissable', async () => {
    const t = setup([{ status: 200, body: { results: 'nope' } }])
    await expect(run(t, t.complete('16 boulevard voltaire'))).resolves.toEqual(
      [],
    )
  })

  it('échoue tout de suite sur 504, sans réessayer', async () => {
    const t = setup([{ status: 504 }])
    await expect(
      run(t, t.complete('16 boulevard voltaire')),
    ).rejects.toMatchObject({
      _tag: 'GeocoderUnavailable',
      status: 504,
    })
    expect(t.calls()).toBe(1)
  })

  it('réessaie après une erreur passagère puis répond', async () => {
    const t = setup([{ status: 500 }, { status: 200, body: geopf() }])
    const items = await run(
      t,
      Effect.gen(function* () {
        const f = yield* Effect.forkChild(t.complete('16 boulevard voltaire'))
        yield* TestClock.adjust('1 second')
        return yield* Fiber.join(f)
      }),
    )
    expect(items).toHaveLength(1)
    expect(t.calls()).toBe(2)
  })
})
