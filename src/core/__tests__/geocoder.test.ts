import { Effect, Fiber, Layer } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { TestClock } from 'effect/testing'
import { ConfigProvider } from 'effect'
import { Geocoder } from '../geocoder'

/** Forme réelle de l'API data.geopf.fr (relevé live, WGS84 degrés). */
const geopfResult = {
  x: 2.366977,
  y: 48.865437,
  country: 'StreetAddress',
  city: 'Paris',
  oldcity: '',
  kind: 'housenumber',
  zipcode: '75011',
  street: 'Boulevard Voltaire',
  metropole: true,
  fulltext: '16 Boulevard Voltaire, 75011 Paris',
  classification: 7,
}

const geopf = (results: unknown[] = [geopfResult]) => ({
  status: 'OK',
  results,
})

/** Item kind "locality" relevé en live : pas de clé street. */
const geopfLocality = {
  x: 4.880911,
  y: 45.748153,
  country: 'StreetAddress',
  city: 'Lyon',
  oldcity: '',
  kind: 'locality',
  zipcode: '69003',
  metropole: true,
  fulltext: 'Place Henri, 69003 Lyon',
  classification: 7,
}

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

type Row = {
  state: string
  query: string
  responses: Array<{ status: number; body?: unknown }>
  calls: number
  advance?: string[]
  expect: { items: true } | { empty: true } | { unavailable: number | null }
}

const rows: Row[] = [
  {
    state: 'requête < 4 car. : [] sans appel HTTP',
    query: 'rue',
    responses: [{ status: 200, body: geopf() }],
    calls: 0,
    expect: { empty: true },
  },
  {
    state: 'requête vide : [] sans appel HTTP',
    query: '',
    responses: [{ status: 200, body: geopf() }],
    calls: 0,
    expect: { empty: true },
  },
  {
    state: 'réponse valide WGS84 : items traduits',
    query: '16 boulevard voltaire',
    responses: [{ status: 200, body: geopf() }],
    calls: 1,
    expect: { items: true },
  },
  {
    state: 'aucun résultat (status OK, results []) : [] légitime',
    query: 'zzzz qqqq',
    responses: [{ status: 200, body: { status: 'OK', results: [] } }],
    calls: 1,
    expect: { empty: true },
  },
  {
    state: 'corps illisible : GeocoderUnavailable (fail closed)',
    query: '16 boulevard voltaire',
    responses: [{ status: 200, body: { results: 'nope' } }],
    calls: 1,
    expect: { unavailable: null },
  },
  {
    state: 'dérive, clé results absente : GeocoderUnavailable',
    query: '16 boulevard voltaire',
    responses: [{ status: 200, body: { status: 'OK' } }],
    calls: 1,
    expect: { unavailable: null },
  },
  {
    state: 'item locality sans street : traduit, pas une dérive (F4)',
    query: 'place henri lyon',
    responses: [{ status: 200, body: geopf([geopfLocality]) }],
    calls: 1,
    expect: { items: true },
  },
  {
    state: 'dérive, item sans coordonnées x/y : GeocoderUnavailable',
    query: '16 boulevard voltaire',
    responses: [
      {
        status: 200,
        body: geopf([{ fulltext: 'Sans coords', street: 'Rue X' }]),
      },
    ],
    calls: 1,
    expect: { unavailable: null },
  },
  {
    state: 'statut amont ≠ OK : retry puis GeocoderUnavailable',
    query: '16 boulevard voltaire',
    responses: [{ status: 200, body: { status: 'ERROR', results: [] } }],
    calls: 5,
    advance: ['1 second', '2 seconds', '4 seconds', '8 seconds'],
    expect: { unavailable: null },
  },
  {
    state: 'statut amont Error transitoire puis succès : retry puis items',
    query: '16 boulevard voltaire',
    responses: [
      {
        status: 200,
        body: {
          status: 'Error',
          error: 'The request is taking too long to complete',
        },
      },
      { status: 200, body: geopf() },
    ],
    calls: 2,
    advance: ['1 second'],
    expect: { items: true },
  },
  {
    state: '504 : échec immédiat, sans retry',
    query: '16 boulevard voltaire',
    responses: [{ status: 504 }],
    calls: 1,
    expect: { unavailable: 504 },
  },
  {
    state: '500 puis succès : retry puis items',
    query: '16 boulevard voltaire',
    responses: [{ status: 500 }, { status: 200, body: geopf() }],
    calls: 2,
    advance: ['1 second'],
    expect: { items: true },
  },
  {
    state: 'retries épuisés (500) : GeocoderUnavailable',
    query: '16 boulevard voltaire',
    responses: [{ status: 500 }],
    calls: 5,
    advance: ['1 second', '2 seconds', '4 seconds', '8 seconds'],
    expect: { unavailable: null },
  },
]

describe('Geocoder.complete — contrat (table des états)', () => {
  it.each(rows)('$state', async (row) => {
    const t = setup(row.responses)
    const outcome = await run(
      t,
      Effect.gen(function* () {
        const f = yield* Effect.forkChild(t.complete(row.query))
        for (const step of row.advance ?? []) yield* TestClock.adjust(step)
        return yield* Fiber.join(f)
      }),
    ).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    )

    expect(t.calls()).toBe(row.calls)

    if ('unavailable' in row.expect) {
      expect(outcome.ok).toBe(false)
      if (!outcome.ok) {
        expect(outcome.error).toMatchObject({ _tag: 'GeocoderUnavailable' })
        if (row.expect.unavailable != null) {
          expect(outcome.error).toMatchObject({
            status: row.expect.unavailable,
          })
        }
      }
    } else if ('empty' in row.expect) {
      expect(outcome).toEqual({ ok: true, value: [] })
    } else {
      expect(outcome.ok).toBe(true)
      if (outcome.ok) expect(outcome.value).toHaveLength(1)
    }
  })
})

describe('Geocoder.complete — traduction de la réponse geopf', () => {
  it('traduit la réponse WGS84 en item interne', async () => {
    const t = setup([{ status: 200, body: geopf() }])
    const [item] = await run(t, t.complete('16 boulevard voltaire'))
    expect(item.geometry.coordinates).toEqual([2.366977, 48.865437])
    expect(item.properties).toMatchObject({
      label: '16 Boulevard Voltaire, 75011 Paris',
      housenumber: '16',
      name: '16 Boulevard Voltaire',
      id: '75056_Boulevard_Voltaire_16',
      postcode: '75011',
      citycode: '75056',
      x: 2.366977,
      y: 48.865437,
      city: 'Paris',
      street: 'Boulevard Voltaire',
    })
  })

  it('traduit un item locality sans street (fallback fulltext, F4)', async () => {
    const t = setup([{ status: 200, body: geopf([geopfLocality]) }])
    const [item] = await run(t, t.complete('place henri lyon'))
    expect(item.geometry.coordinates).toEqual([4.880911, 45.748153])
    expect(item.properties).toMatchObject({
      label: 'Place Henri, 69003 Lyon',
      name: 'Place Henri, 69003 Lyon',
      postcode: '69003',
      city: 'Lyon',
    })
  })
})

describe('Geocoder.complete — transitoire amont vs dérive de forme', () => {
  const failing = async (
    responses: Array<{ status: number; body?: unknown }>,
    advance: string[],
  ) => {
    const t = setup(responses)
    const error = await run(
      t,
      Effect.gen(function* () {
        const f = yield* Effect.forkChild(t.complete('16 boulevard voltaire'))
        for (const step of advance) yield* TestClock.adjust(step)
        return yield* Fiber.join(f)
      }),
    ).then(
      () => null,
      (e: unknown) => e,
    )
    return { error, calls: t.calls() }
  }

  it('statut amont ≠ OK : msg « upstream status », retenté puis échec', async () => {
    const { error, calls } = await failing(
      [
        {
          status: 200,
          body: {
            status: 'Error',
            error: 'The request is taking too long to complete',
          },
        },
      ],
      ['1 second', '2 seconds', '4 seconds', '8 seconds'],
    )
    expect(calls).toBe(5)
    expect(error).toMatchObject({
      _tag: 'GeocoderUnavailable',
      msg: 'geocoder upstream status Error',
    })
  })

  it('dérive de forme : msg « schema drift », aucun retry', async () => {
    const { error, calls } = await failing(
      [{ status: 200, body: { status: 'OK', results: 'nope' } }],
      [],
    )
    expect(calls).toBe(1)
    expect(error).toMatchObject({
      _tag: 'GeocoderUnavailable',
      msg: 'geocoder response unreadable (schema drift)',
    })
  })
})
