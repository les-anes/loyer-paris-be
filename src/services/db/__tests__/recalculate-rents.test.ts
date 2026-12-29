import { MongoClient, ObjectId } from 'mongodb'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { closeAllConnections, ensureIndexes } from '@db/db'
import { RentDocument } from '@db/rent.model'
import { FilterFactory } from '@services/filters/encadrement-filter/filter-factory'
import {
  infoToFilterFromRent,
  isDateCoveredByPeriods,
  recalculateRent,
  recalculateRents,
} from '@services/db/recalculate-rents'

const doc = (over: Partial<RentDocument> = {}): RentDocument =>
  ({
    _id: new ObjectId(),
    id: 'recalc-1',
    website: 'orpi',
    isLegal: true,
    maxPrice: 0,
    district: 'Zone 1',
    price: 900,
    priceExcludingCharges: 425,
    surface: 30,
    city: 'tours',
    mainCity: 'tours',
    createdAt: new Date('2025-06-01T00:00:00.000Z'),
    lastSeen: new Date('2025-06-01T00:00:00.000Z'),
    roomCount: 2,
    yearBuilt: [1980],
    hasFurniture: false,
    isHouse: false,
    latitude: '47.395476',
    longitude: '0.69472',
    ...over,
  }) as unknown as RentDocument

describe('recalculate-rents — sélection du barème par date', () => {
  it('considère une date antérieure à la première période comme hors période', () => {
    expect(isDateCoveredByPeriods('tours', new Date('2022-06-01'))).toBe(false)
  })

  it('couvre toute la journée du 31 décembre', () => {
    expect(
      isDateCoveredByPeriods('tours', new Date('2024-12-31T18:00:00.000Z')),
    ).toBe(true)
  })

  it('couvre les dates des périodes et celles postérieures au dernier barème', () => {
    expect(isDateCoveredByPeriods('tours', new Date('2024-06-01'))).toBe(true)
    expect(isDateCoveredByPeriods('tours', new Date('2025-06-01'))).toBe(true)
    // après le dernier fichier : le dernier barème connu s'applique
    expect(isDateCoveredByPeriods('tours', new Date('2026-06-01'))).toBe(true)
  })
})

describe('recalculate-rents — construction de InfoToFilter', () => {
  it('reprend les champs de l’annonce et la date de création comme date du bail', () => {
    const rent = doc()

    expect(infoToFilterFromRent(rent, rent.createdAt)).toEqual({
      roomCount: 2,
      hasFurniture: false,
      postalCode: null,
      coordinates: { lat: 47.395476, lng: 0.69472 },
      blurryCoordinates: null,
      city: 'tours',
      yearBuilt: [1980],
      districtName: 'Zone 1',
      isHouse: false,
      rentalStartDate: rent.createdAt,
    })
  })

  it('garde le quartier parisien comme districtName', () => {
    const rent = doc({
      mainCity: 'paris',
      city: 'paris' as never,
      district: 'Rochechouart',
    })

    expect(infoToFilterFromRent(rent, rent.createdAt).districtName).toBe(
      'Rochechouart',
    )
  })

  it('ignore un district incohérent pour retomber sur le code postal', () => {
    const rent = doc({
      mainCity: 'la rochelle',
      city: 'la rochelle' as never,
      district: 'Saint-Fargeau',
      postalCode: '17000',
      latitude: undefined,
      longitude: undefined,
    })

    expect(infoToFilterFromRent(rent, rent.createdAt)).toMatchObject({
      districtName: undefined,
      postalCode: '17000',
    })
  })
})

describe('recalculate-rents — recalcul unitaire', () => {
  afterEach(() => vi.restoreAllMocks())

  const mockFiltered = (result: unknown) => {
    const find = vi.fn().mockResolvedValue(result)
    const spy = vi
      .spyOn(FilterFactory.prototype, 'currentEncadrementFilter')
      .mockReturnValue({ find } as never)
    return { find, spy }
  }

  it('calcule maxPrice = max barème × surface et en déduit isLegal', async () => {
    const { find, spy } = mockFiltered({
      maxPrice: 20,
      districtName: 'Zone 1',
    })

    const result = await recalculateRent(doc())

    expect(result).toEqual({
      status: 'computed',
      maxPrice: 600,
      isLegal: true,
      district: 'Zone 1',
    })
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({
        districtName: 'Zone 1',
        rentalStartDate: new Date('2025-06-01T00:00:00.000Z'),
      }),
    )
    expect(find).toHaveBeenCalledTimes(1)
  })

  it('sans barème trouvé, ne propose pas de recalcul', async () => {
    mockFiltered(null)

    expect(await recalculateRent(doc())).toEqual({ status: 'unmatched' })
  })

  it('avant la première période, ne lance même pas le filtre', async () => {
    const { spy } = mockFiltered({ maxPrice: 20, districtName: 'Zone 1' })

    expect(
      await recalculateRent(doc({ createdAt: new Date('2022-06-01') })),
    ).toEqual({ status: 'out-of-period' })
    expect(spy).not.toHaveBeenCalled()
  })

  it.each([
    ['main-city inconnue', { mainCity: 'atlantide' }, 'mainCity'],
    ['createdAt invalide', { createdAt: new Date('invalid') }, 'createdAt'],
    ['surface nulle', { surface: 0 }, 'surface'],
    [
      'loyer hors charges manquant',
      { priceExcludingCharges: undefined },
      'priceExcludingCharges',
    ],
  ])('refuse une annonce invalide (%s)', async (_label, over, reason) => {
    expect(await recalculateRent(doc(over))).toEqual({
      status: 'invalid',
      reason,
    })
  })
})

describe('recalculate-rents — intégration FakeFilter + Mongo', () => {
  let client: MongoClient
  // Dans les tests, MONGODB_URI et MONGODB_URI_ZONES pointent sur la même Mongo.
  const db = () => client.db(client.options.dbName ?? 'loyer-paris-be')

  const insertFixtures = async () => {
    await db()
      .collection('toursgeojsons')
      .insertOne({
        type: 'Feature',
        properties: {
          city: 'Tours',
          codeObservatoire: 'B3700',
          codeInsee: '37261',
          zone: '1',
          postalCode: '37000',
          year: '2025',
          __test: 'recalc',
        },
        geometry: { type: 'Point', coordinates: [0.69472, 47.395476] },
      })
    await db()
      .collection('toulousegeojsons')
      .insertMany([
        {
          type: 'Feature',
          properties: {
            city: 'Baziège',
            codeObservatoire: 'B3100',
            codeInsee: '31045',
            zone: '5',
            postalCode: '31450',
            year: '2025',
            __test: 'recalc',
          },
          geometry: { type: 'Point', coordinates: [1.6, 43.45] },
        },
        {
          type: 'Feature',
          properties: {
            city: 'Toulouse',
            codeObservatoire: 'B3100',
            codeInsee: '31555',
            zone: '1',
            postalCode: '31000',
            year: '2025',
            __test: 'recalc',
          },
          geometry: { type: 'Point', coordinates: [1.444, 43.604] },
        },
      ])
    await db()
      .collection('rents')
      .insertMany([
        {
          _id: new ObjectId(),
          id: 'recalc-2024',
          website: 'orpi',
          isLegal: false,
          maxPrice: 400,
          district: 'Zone 1',
          price: 900,
          priceExcludingCharges: 425,
          surface: 30,
          city: 'tours',
          mainCity: 'tours',
          createdAt: new Date('2024-06-01T00:00:00.000Z'),
          lastSeen: new Date('2024-06-01T00:00:00.000Z'),
          roomCount: 2,
          yearBuilt: [1980],
          hasFurniture: false,
          isHouse: false,
        },
        {
          _id: new ObjectId(),
          id: 'recalc-2025',
          website: 'orpi',
          isLegal: false,
          maxPrice: 400,
          district: 'Zone 1',
          price: 900,
          priceExcludingCharges: 425,
          surface: 30,
          city: 'tours',
          mainCity: 'tours',
          createdAt: new Date('2025-06-01T00:00:00.000Z'),
          lastSeen: new Date('2025-06-01T00:00:00.000Z'),
          roomCount: 2,
          yearBuilt: [1980],
          hasFurniture: false,
          isHouse: false,
        },
      ])
  }

  const cleanFixtures = async () => {
    await db()
      .collection('rents')
      .deleteMany({ id: { $regex: '^recalc-' } })
    for (const collection of ['toursgeojsons', 'toulousegeojsons']) {
      await db()
        .collection(collection)
        .deleteMany({ 'properties.__test': 'recalc' })
    }
  }

  beforeAll(async () => {
    await ensureIndexes()
    client = new MongoClient(process.env.MONGODB_URI)
    await client.connect()
    await cleanFixtures()
    await insertFixtures()
  })

  afterAll(async () => {
    await cleanFixtures()
    await client?.close()
    await closeAllConnections()
  })

  const rawRent = async (id: string) => db().collection('rents').findOne({ id })

  it('en dry-run, calcule les changements sans écrire en base', async () => {
    const stats = await recalculateRents({
      mainCity: 'tours',
      apply: false,
    })

    expect(stats.scanned).toBe(2)
    expect(stats.changed).toBe(2)
    expect(stats.unchanged).toBe(0)
    expect(stats.errors).toBe(0)
    expect((await rawRent('recalc-2024'))?.maxPrice).toBe(400)
    expect((await rawRent('recalc-2025'))?.maxPrice).toBe(400)
  })

  it('applique le barème de l’année de l’annonce (2024 vs 2025)', async () => {
    const stats = await recalculateRents({ mainCity: 'tours', apply: true })

    expect(stats.changed).toBe(2)
    // 2024 : Tours zone 1 Appartement 2P 1971-1990 → max 14,04 × 30 = 421,20
    expect(await rawRent('recalc-2024')).toMatchObject({
      maxPrice: 421.2,
      isLegal: false,
    })
    // 2025 : même ligne → max 14,40 × 30 = 432 → 425 passe sous le plafond
    expect(await rawRent('recalc-2025')).toMatchObject({
      maxPrice: 432,
      isLegal: true,
    })
  })

  it('au second passage, tout est inchangé', async () => {
    const stats = await recalculateRents({ mainCity: 'tours', apply: false })

    expect(stats.scanned).toBe(2)
    expect(stats.changed).toBe(0)
    expect(stats.unchanged).toBe(2)
  })

  it('retrouve le barème quand la ville stockée est désaccentuée', async () => {
    // « baziege » (clé classic-cities) vs « Baziège » (geojson) : le filtre
    // résout le libellé officiel pour retrouver la commune.
    const result = await recalculateRent(
      doc({
        mainCity: 'toulouse',
        city: 'baziege' as never,
        district: 'Zone 5',
        createdAt: new Date('2025-06-01T00:00:00.000Z'),
      }),
    )

    expect(result.status).toBe('computed')
  })

  it('une maison dans une zone sans barème Maison reste sans barème', async () => {
    const result = await recalculateRent(
      doc({
        mainCity: 'toulouse',
        city: 'toulouse' as never,
        district: 'Zone 1',
        isHouse: true,
        createdAt: new Date('2025-06-01T00:00:00.000Z'),
      }),
    )

    expect(result).toEqual({ status: 'unmatched' })
  })

  it('détaille les annonces non recalculées (hors période / invalides)', async () => {
    await db()
      .collection('rents')
      .insertMany([
        doc({
          id: 'recalc-out',
          createdAt: new Date('2022-06-01T00:00:00.000Z'),
        }),
        doc({ id: 'recalc-invalid', surface: 0 }),
      ])

    const stats = await recalculateRents({ mainCity: 'tours' })

    expect(stats.outOfPeriod).toBe(1)
    expect(stats.invalid).toBe(1)
    expect(stats.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'recalc-out', status: 'out-of-period' }),
        expect.objectContaining({
          id: 'recalc-invalid',
          status: 'invalid',
          reason: 'surface',
        }),
      ]),
    )
  })
})
