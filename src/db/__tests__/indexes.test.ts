import { MongoClient, type IndexDescription } from 'mongodb'
import { closeAllConnections, ensureIndexes } from '@db/db'

/**
 * Parité des index : la couche native (src/db/db.ts) doit recréer exactement
 * les index que mongoose créait à partir des schémas (autoIndex) :
 * - rents : unique { id, website, priceExcludingCharges }
 * - incompleterents : unique { id, website }
 * - baties : unique { OBJECTID } + 2dsphere { geometry }
 * - chaque collection de zones : 2dsphere { geometry }
 * Chaque collection a aussi l'index `_id_` inhérent.
 */

interface ListedIndex {
  name: string
  key: Record<string, unknown>
  unique?: boolean
}

const normalize = (indexes: ListedIndex[]) =>
  indexes
    .map((i) => ({
      name: i.name,
      key: i.key,
      unique: i.unique === true,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))

const expected = (specs: IndexDescription[]): ListedIndex[] =>
  normalize([
    { name: '_id_', key: { _id: 1 } },
    ...specs.map((s) => ({
      name: Object.entries(s.key)
        .map(([k, v]) => `${k}_${v}`)
        .join('_'),
      key: s.key as Record<string, unknown>,
      unique: s.unique === true,
    })),
  ])

const zoneNames = [
  'lyongeojsons',
  'lillegeojsons',
  'plainecommunegeojsons',
  'estensemblegeojsons',
  'parisgeojsons',
  'montpelliergeojsons',
  'bordeauxgeojsons',
  'paysbasquegeojsons',
  'grenoblegeojsons',
  'toulousegeojsons',
  'brestgeojsons',
  'saintmalogeojsons',
  'alencongeojsons',
  'rennesgeojsons',
  'larochellegeojsons',
  'toulongeojsons',
  'annecygeojsons',
  'marseillegeojsons',
  'nicegeojsons',
  'nantesgeojsons',
  'strasbourggeojsons',
  'nancygeojsons',
  'toursgeojsons',
  'arrasgeojsons',
  'vannesgeojsons',
  'clermontferrandgeojsons',
  'bastiageojsons',
  'ajacciogeojsons',
  'arlesgeojsons',
  'frejusgeojsons',
]

const rentUniqueIndex = [
  { key: { id: 1, website: 1, priceExcludingCharges: 1 }, unique: true },
]
const incompleteRentUniqueIndex = [{ key: { id: 1, website: 1 }, unique: true }]
const empriseBatieIndexes = [
  { key: { OBJECTID: 1 }, unique: true },
  { key: { geometry: '2dsphere' } },
]
const zoneIndexes = [{ key: { geometry: '2dsphere' } }]

describe('parité des index MongoDB (driver natif vs schémas mongoose)', () => {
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

  const listIndexes = async (collection: string): Promise<ListedIndex[]> => {
    const db = client.db(client.options.dbName ?? 'loyer-paris-be')
    return normalize(
      (await db
        .collection(collection)
        .listIndexes()
        .toArray()) as ListedIndex[],
    )
  }

  it('rents : _id_ + unique id/website/priceExcludingCharges', async () => {
    expect(await listIndexes('rents')).toEqual(expected(rentUniqueIndex))
  })

  it('incompleterents : _id_ + unique id/website', async () => {
    expect(await listIndexes('incompleterents')).toEqual(
      expected(incompleteRentUniqueIndex),
    )
  })

  it('baties : _id_ + unique OBJECTID + 2dsphere geometry', async () => {
    expect(await listIndexes('baties')).toEqual(expected(empriseBatieIndexes))
  })

  it.each(zoneNames)('zones %s : _id_ + 2dsphere geometry', async (name) => {
    expect(await listIndexes(name)).toEqual(expected(zoneIndexes))
  })

  it("l'index unique de rents rejette un doublon (code 11000)", async () => {
    const db = client.db(client.options.dbName ?? 'loyer-paris-be')
    const rents = db.collection('rents')
    const doc = {
      id: 'dup',
      website: 'orpi',
      priceExcludingCharges: 880,
      isLegal: true,
      maxPrice: 30,
      district: 'Zone 2',
      price: 900,
      surface: 30,
      city: 'paris',
      mainCity: 'paris',
      createdAt: new Date(),
      lastSeen: new Date(),
    }
    await rents.insertOne(doc)
    const { _id, ...withoutId } = doc
    const dup = await rents
      .insertOne(withoutId)
      .then(() => null)
      .catch((err) => err)
    expect(dup).toMatchObject({
      code: 11000,
      keyValue: { id: 'dup', website: 'orpi', priceExcludingCharges: 880 },
    })
    await rents.deleteMany({ id: 'dup' })
  })
})
