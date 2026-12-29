import { MongoClient, type Db, type IndexDescription } from 'mongodb'
import { Schema } from 'effect'

import { PrettyLog } from '@services/helpers/pretty-log'
import { MongoCollection } from './collection'
import {
  RentDocument,
  rentIndexes,
  type RentDocument as RentDoc,
} from './rent.model'
import {
  IncompleteRentDocument,
  incompleteRentIndexes,
  type IncompleteRentDocument as IncompleteRentDoc,
} from './incomplete-rent.model'
import {
  EmpriseBatieDocument,
  empriseBatieIndexes,
  type EmpriseBatieDocument as EmpriseBatieDoc,
} from './emprisebatie.model'
import { ZoneRow, zoneIndexes, type ZoneDocument } from './zone.model'

export interface DbConnection {
  readonly name: string
  /** Client du driver : aucune I/O tant que `connect()` n'est pas appelé. */
  readonly client: MongoClient
  /** Ouvre la connexion au premier appel, puis renvoie la même Db. */
  connect(): Promise<Db>
  close(): Promise<void>
}

/**
 * Trois connexions natives (driver MongoDB) :
 * - principale (rents, incompleteRents)
 * - zones (collections geojson des main-cities)
 * - emprise batie
 *
 * `makeConnection` n'ouvre aucune connexion : elles sont paresseuses, ouvertes
 * au premier appel à `connect()` (donc à la première requête d'une collection).
 * Importer `@db/db` n'a plus d'effet de bord réseau.
 */
export function makeConnection(
  uri: string,
  name: string,
  defaultDbName: string,
): DbConnection {
  const isDev = process.env.CURRENT_ENV === 'dev'
  // `monitorCommands` n'existe que pour le log dev : sans l'option, le
  // listener `commandStarted` ci-dessous ne serait jamais appelé.
  const client = new MongoClient(uri, { monitorCommands: isDev })

  // Debug des requêtes en dev (ex-mongoose.set('debug') en CURRENT_ENV=dev).
  if (isDev) {
    client.on('commandStarted', (event) => {
      PrettyLog.call(
        `MongoDB :: ${name} ${event.commandName}(${JSON.stringify(event.command)})`,
      )
    })
  }
  // 'close' n'est jamais émis par client.close() : c'est 'topologyClosed'
  // qui signale la fermeture réelle de la topologie.
  client.on('topologyClosed', () => {
    PrettyLog.call(`MongoDB :: disconnected ${name}`, 'green')
  })

  let ready: Promise<Db> | null = null

  const connect = (): Promise<Db> => {
    if (!ready) {
      ready = client.connect().then(() => {
        PrettyLog.call(`MongoDB :: connected ${name}`, 'green')
        return client.db(client.options.dbName ?? defaultDbName)
      })
      // Branche dédiée pour éviter une unhandled rejection si personne
      // n'attend `ready` (ex : env de test sans la base visée).
      ready.catch((error) => {
        PrettyLog.call(
          `MongoDB :: connection ${name} ${JSON.stringify(error)}`,
          'red',
        )
      })
    }
    return ready
  }

  return { client, connect, close: () => client.close(), name }
}

// Use
const localConnectionString = 'mongodb://localhost/loyer-paris-be'

const rentConnection = makeConnection(
  process.env.MONGODB_URI || localConnectionString,
  'rents',
  'loyer-paris-be',
)
const empriseBatieConnection = makeConnection(
  process.env.MONGODB_URI_EMPRISE_BATIE || localConnectionString,
  'emprise-batie',
  'loyer-paris-be',
)
const zonesConnection = makeConnection(
  process.env.MONGODB_URI_ZONES || localConnectionString,
  'zones',
  'loyer-paris-be',
)

const collectionOf =
  (
    connection: DbConnection,
    name: string,
  ): (() => Promise<
    import('mongodb').Collection<import('mongodb').Document>
  >) =>
  () =>
    connection.connect().then((db) => db.collection(name))

export const Rent = new MongoCollection<RentDoc>(
  collectionOf(rentConnection, 'rents'),
  RentDocument,
)
export const IncompleteRent = new MongoCollection<IncompleteRentDoc>(
  collectionOf(rentConnection, 'incompleterents'),
  IncompleteRentDocument,
)
export const EmpriseBatie = new MongoCollection<EmpriseBatieDoc>(
  collectionOf(empriseBatieConnection, 'baties'),
  EmpriseBatieDocument,
)

export type ZoneCollection = MongoCollection<ZoneDocument>

const zoneCollection = (name: string): ZoneCollection =>
  new MongoCollection<ZoneDocument>(
    collectionOf(zonesConnection, name),
    ZoneRow as unknown as Schema.Schema<ZoneDocument>,
  )

// https://www.data.gouv.fr/fr/datasets/resultats-des-observatoires-locaux-des-loyers-par-agglomeration/
export const LyonGeojson = zoneCollection('lyongeojsons')
export const LilleGeojson = zoneCollection('lillegeojsons')
export const PlaineCommuneGeojson = zoneCollection('plainecommunegeojsons')
export const EstEnsembleGeojson = zoneCollection('estensemblegeojsons')
export const ParisGeojson = zoneCollection('parisgeojsons')
export const MontpellierGeojson = zoneCollection('montpelliergeojsons')
export const BordeauxGeojson = zoneCollection('bordeauxgeojsons')
export const PaysBasqueGeojson = zoneCollection('paysbasquegeojsons')
export const GrenobleGeojson = zoneCollection('grenoblegeojsons')
export const ToulouseGeojson = zoneCollection('toulousegeojsons')
export const BrestGeojson = zoneCollection('brestgeojsons')
export const SaintMaloGeojson = zoneCollection('saintmalogeojsons')
export const AlençonGeojson = zoneCollection('alencongeojsons')
export const RennesGeojson = zoneCollection('rennesgeojsons')
export const LaRochelleGeojson = zoneCollection('larochellegeojsons')
export const ToulonGeojson = zoneCollection('toulongeojsons')
export const AnnecyGeojson = zoneCollection('annecygeojsons')
export const MarseilleGeojson = zoneCollection('marseillegeojsons')
export const NiceGeojson = zoneCollection('nicegeojsons')
export const NantesGeojson = zoneCollection('nantesgeojsons')
export const StrasbourgGeojson = zoneCollection('strasbourggeojsons')
export const NancyGeojson = zoneCollection('nancygeojsons')
export const ToursGeojson = zoneCollection('toursgeojsons')
export const ArrasGeojson = zoneCollection('arrasgeojsons')
export const VannesGeojson = zoneCollection('vannesgeojsons')
export const ClermontFerrandGeojson = zoneCollection('clermontferrandgeojsons')
export const BastiaGeojson = zoneCollection('bastiageojsons')
export const AjaccioGeojson = zoneCollection('ajacciogeojsons')
export const ArlesGeojson = zoneCollection('arlesgeojsons')
export const FréjusGeojson = zoneCollection('frejusgeojsons')

const zoneCollectionNames = [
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

const ensureConnectionIndexes = async (
  connection: DbConnection,
  specs: Array<[string, IndexDescription[]]>,
): Promise<void> => {
  const db = await connection.connect()
  await Promise.all(
    specs.map(([name, indexes]) => db.collection(name).createIndexes(indexes)),
  )
}

/**
 * Crée les index attendus sur les trois bases (l'ancien autoIndex de
 * mongoose). `createIndexes` est idempotent : un index identique déjà présent
 * est laissé tel quel.
 *
 * Appelé explicitement par le serveur au démarrage (prod) ou à la main via
 * `npm run db:indexes` — plus au chargement du module : importer `@db/db`
 * n'a pas d'effet de bord.
 */
export async function ensureIndexes(): Promise<void> {
  await Promise.all([
    ensureConnectionIndexes(rentConnection, [
      ['rents', rentIndexes],
      ['incompleterents', incompleteRentIndexes],
    ]),
    ensureConnectionIndexes(empriseBatieConnection, [
      ['baties', empriseBatieIndexes],
    ]),
    ensureConnectionIndexes(
      zonesConnection,
      zoneCollectionNames.map(
        (name) => [name, zoneIndexes] as [string, IndexDescription[]],
      ),
    ),
  ])
}

export const closeAllConnections = async () => {
  await Promise.all(
    [rentConnection, empriseBatieConnection, zonesConnection].map(
      (connection) => connection.close(),
    ),
  )
}
