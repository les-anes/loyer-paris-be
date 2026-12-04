import { MongoClient } from 'mongodb'
import { closeAllConnections, indexesReady, Rent } from '@db/db'
import { PrettyLog } from '@services/helpers/pretty-log'
import { getClassicData } from '@services/db/queries/get-classic-data'
import { getRelevantAdsData } from '@services/db/queries/get-relevants-ad'

/**
 * LPB-17 F6 : les lectures ne fail pas closed. Des documents legacy
 * mongoose-era (champs null, `yearBuilt` scalaire) insérés en brut dans
 * `rents` ne doivent pas faire lever find/findOne ni les read-models :
 * ils sont ignorés et loggés, les documents valides sont retournés.
 */

const baseAd = (id: string, over: object = {}) => ({
  id,
  url: `https://orpi.fr/${id}`,
  website: 'orpi',
  isLegal: true,
  maxPrice: 30,
  district: 'Zone 2',
  price: 900,
  priceExcludingCharges: 880,
  surface: 30,
  city: 'paris',
  mainCity: 'paris',
  postalCode: '75011',
  longitude: '2.35',
  latitude: '48.85',
  hasFurniture: false,
  isHouse: false,
  roomCount: 2,
  renter: 'Orpi',
  createdAt: new Date(),
  lastSeen: new Date(),
  ...over,
})

const legacyDocs = [
  baseAd('legacy-valid'),
  // mongoose-era : champ optionnel stocké à null
  baseAd('legacy-renter-null', { renter: null }),
  baseAd('legacy-url-null', { url: null }),
  // rent.model 2019-10 -> 2020-01 : yearBuilt était un Number
  baseAd('legacy-yearbuilt-scalar', { yearBuilt: 1950 }),
]

describe('lectures tolérantes aux documents legacy (LPB-17 F6)', () => {
  let client: MongoClient
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeAll(async () => {
    await indexesReady
    client = new MongoClient(process.env.MONGODB_URI)
    await client.connect()
    await client
      .db(client.options.dbName ?? 'loyer-paris-be')
      .collection('rents')
      .insertMany(legacyDocs as never[])
    logSpy = vi.spyOn(PrettyLog, 'call').mockImplementation(() => {})
  })

  afterAll(async () => {
    logSpy.mockRestore()
    // La Mongo en mémoire est partagée entre fichiers de test : on retire
    // nos fixtures legacy pour ne pas polluer les suites suivantes.
    await client
      ?.db(client.options.dbName ?? 'loyer-paris-be')
      .collection('rents')
      .deleteMany({ id: { $regex: '^legacy-' } })
    await client?.close()
    await closeAllConnections()
  })

  const loggedText = () =>
    logSpy.mock.calls.map((c) => String(c[0])).join('\n')

  it('find décode par document : valides retournés, invalides ignorés et loggés', async () => {
    const rows = await Rent.find({ id: { $regex: '^legacy-' } })

    expect(rows.map((r) => r.id)).toEqual(['legacy-valid'])

    const logs = loggedText()
    expect(logs).toContain('renter')
    expect(logs).toContain('url')
    expect(logs).toContain('yearBuilt')
    // chaque log porte le _id du document ignoré
    const skippedIds = legacyDocs.slice(1).map((d) => d.id)
    expect(logs).toContain('_id=')
    expect(skippedIds.length).toBe(3)
  })

  it('findOne sur un document invalide renvoie null + log, au lieu de lever', async () => {
    logSpy.mockClear()

    const bad = await Rent.findOne({ id: 'legacy-renter-null' })
    expect(bad).toBeNull()
    expect(loggedText()).toContain('renter')

    const good = await Rent.findOne({ id: 'legacy-valid' })
    expect(good?.priceExcludingCharges).toBe(880)
  })

  it('getClassicData ne lève pas et retourne les lignes valides', async () => {
    const rows = (await getClassicData('all')) as { id: string }[]
    expect(rows.map((r) => r.id)).toContain('legacy-valid')
    expect(rows.map((r) => r.id)).not.toContain('legacy-renter-null')
    expect(rows.map((r) => r.id)).not.toContain('legacy-url-null')
    expect(rows.map((r) => r.id)).not.toContain('legacy-yearbuilt-scalar')
  })

  it('getRelevantAdsData ne lève pas malgré le url:null (LPB-12 F6 repro)', async () => {
    const ads = await getRelevantAdsData({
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
    expect(ads.map((a) => a.id)).toContain('legacy-valid')
    expect(ads.map((a) => a.id)).not.toContain('legacy-url-null')
  })
})
