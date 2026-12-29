import { MongoClient } from 'mongodb'
import { closeAllConnections, ensureIndexes, Rent } from '@db/db'
import { SaveRentService } from '@services/db/save-rent'
import {
  getAdsOfTodayByWebsite,
  getAdsOfWeekByWebsite,
} from '@services/db/queries/get-ads-of-today-by-website'
import { getAdsWithCoordinates } from '@services/db/queries/get-ads-with-coordinates'
import { getAllWithoutFilterData } from '@services/db/queries/get-all-without-filter'
import { getClassicData } from '@services/db/queries/get-classic-data'
import { getLegalPerCity } from '@services/db/queries/get-legal-per-city'
import { getLegalPerClassicRenterData } from '@services/db/queries/get-legal-per-classic-renter'
import { getLegalPerDate } from '@services/db/queries/get-legal-per-date'
import { getLegalPerDistrict } from '@services/db/queries/get-legal-per-district'
import {
  getRelevantAdsData,
  getRelevantAdsDataTotalCount,
} from '@services/db/queries/get-relevants-ad'
import { getShamefulAdsData } from '@services/db/queries/get-shameful-ads'

/**
 * Round-trip réel (mongodb-memory-server, aucune mock) : SaveRentService écrit
 * via le driver natif (encodage Effect Schema à l'écriture), puis chaque
 * read-model relit la collection — aucun ne doit lever de SchemaError.
 * Regarde F1 : coordonnées number castées en string, `undefined` lâché.
 */

const ad = (over: object = {}) => ({
  id: 'roundtrip-1',
  url: 'https://orpi.fr/roundtrip-1',
  website: 'orpi',
  isLegal: true,
  maxPrice: 30,
  price: 900,
  priceExcludingCharges: 880,
  surface: 30,
  city: 'paris',
  mainCity: 'paris',
  district: 'Zone 2',
  postalCode: '75011',
  latitude: 48.85,
  longitude: 2.35,
  hasFurniture: false,
  renter: 'Orpi',
  ...over,
})

describe('round-trip réel save -> read-models (LPB-12 F1)', () => {
  let client: MongoClient

  beforeAll(async () => {
    await ensureIndexes()
    client = new MongoClient(process.env.MONGODB_URI)
    await client.connect()
  })

  afterAll(async () => {
    await client?.close()
    await closeAllConnections()
  })

  const rawRents = () =>
    client
      .db(client.options.dbName ?? 'loyer-paris-be')
      .collection('rents')
      .find({})
      .toArray()

  it('stocke les coordonnées number en string et lâche les undefined', async () => {
    await new SaveRentService(ad({ url: undefined }) as never).save()

    const raw = await rawRents()
    expect(raw).toHaveLength(1)
    expect(raw[0].latitude).toBe('48.85')
    expect(raw[0].longitude).toBe('2.35')
    expect(raw[0]).not.toHaveProperty('url')
    expect(raw[0].hasFurniture).toBe(false)
  })

  it('rejette un document invalide (champ requis manquant) sans rien écrire', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    await new SaveRentService(ad({ id: undefined }) as never).save()

    expect(consoleError).toHaveBeenCalled()
    expect(await rawRents()).toHaveLength(1)
    consoleError.mockRestore()
  })

  it('chaque read-model relit la collection sans SchemaError', async () => {
    await expect(getAdsOfTodayByWebsite()).resolves.toEqual([
      { website: 'orpi', count: 1 },
    ])
    await expect(getAdsOfWeekByWebsite()).resolves.toEqual([
      { website: 'orpi', count: 1 },
    ])

    const withCoords = await getAdsWithCoordinates('all', null)
    expect(withCoords).toHaveLength(1)
    expect(withCoords[0].district).toBe('Zone 2')

    await expect(getAllWithoutFilterData()).resolves.toHaveLength(1)
    await expect(getClassicData('all')).resolves.toHaveLength(1)
    await expect(getLegalPerCity('all')).resolves.toBeInstanceOf(Array)
    await expect(
      getLegalPerClassicRenterData('all', null, /orpi/i),
    ).resolves.toHaveLength(1)
    await expect(
      getLegalPerDate('all', [], null, null, null, null, null),
    ).resolves.toBeInstanceOf(Array)
    await expect(getLegalPerDistrict('all')).resolves.toBeInstanceOf(Array)

    const relevant = await getRelevantAdsData({
      mainCity: 'all',
      city: 'all',
      districtList: [],
      surfaceRange: null,
      priceRange: null,
      exceedingRange: null,
      roomRange: null,
      hasFurniture: null,
      isHouse: null,
      isLegal: true,
    })
    expect(relevant).toHaveLength(1)
    expect(relevant[0].latitude).toBe('48.85')
    await expect(
      getRelevantAdsDataTotalCount({
        mainCity: 'all',
        city: 'all',
        districtList: [],
        surfaceRange: null,
        priceRange: null,
        exceedingRange: null,
        roomRange: null,
        hasFurniture: null,
        isHouse: null,
        isLegal: true,
      }),
    ).resolves.toBe(1)

    await expect(getShamefulAdsData('all')).resolves.toEqual([])

    // findOne strict aussi
    const one = await Rent.findOne({ id: 'roundtrip-1' })
    expect(one?.priceExcludingCharges).toBe(880)
  })
})
