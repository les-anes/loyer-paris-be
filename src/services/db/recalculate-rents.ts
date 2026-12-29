import { Rent } from '@db/db'
import { RentDocument } from '@db/rent.model'
import { InfoToFilter } from '@interfaces/ad'
import { AvailableCities } from '@services/city-config/classic-cities'
import {
  getFakeCities,
  rentControlPeriods,
} from '@services/city-config/city-selectors'
import { AvailableMainCities, CITIES } from '@services/city-config/main-cities'
import { DistrictFilterFactory } from '@services/filters/district-filter/district-filter-factory'
import { FilterFactory } from '@services/filters/encadrement-filter/filter-factory'
import { isDateInPeriod } from '@services/filters/encadrement-filter/json-path'
import { roundNumber } from '@services/helpers/round-number'

export type RentRecalculation =
  | {
      status: 'computed'
      maxPrice: number
      isLegal: boolean
      district: string
    }
  | { status: 'unmatched' }
  | { status: 'out-of-period' }
  | { status: 'invalid'; reason: string }

export interface RecalculationOptions {
  apply?: boolean
  mainCity?: AvailableMainCities
  fakeOnly?: boolean
  since?: Date
  until?: Date
  limit?: number
  batchSize?: number
  maxExamples?: number
  maxIssues?: number
  onBatch?: (stats: RecalculationStats) => void
  onError?: (doc: RentDocument, error: unknown) => void
}

export interface RecalculationChange {
  id: string
  website: string
  mainCity: string
  district: string
  createdAt: Date | null
  before: { maxPrice: number; isLegal: boolean }
  after: { maxPrice: number; isLegal: boolean }
}

export type RecalculationIssueStatus = 'unmatched' | 'out-of-period' | 'invalid'

export interface RecalculationIssue {
  id: string
  website: string
  mainCity: string
  district: string
  createdAt: Date | null
  status: RecalculationIssueStatus
  reason?: string
  isHouse?: boolean | null
}

export interface RecalculationStats {
  scanned: number
  changed: number
  unchanged: number
  unmatched: number
  outOfPeriod: number
  invalid: number
  errors: number
  changesByMainCity: Record<string, number>
  examples: RecalculationChange[]
  issues: RecalculationIssue[]
}

const emptyStats = (): RecalculationStats => ({
  scanned: 0,
  changed: 0,
  unchanged: 0,
  unmatched: 0,
  outOfPeriod: 0,
  invalid: 0,
  errors: 0,
  changesByMainCity: {},
  examples: [],
  issues: [],
})

/**
 * Champs nécessaires au recalcul : on évite de rapatrier les annonces complètes.
 */
const PROJECTION = {
  _id: 1,
  id: 1,
  website: 1,
  mainCity: 1,
  city: 1,
  district: 1,
  surface: 1,
  priceExcludingCharges: 1,
  maxPrice: 1,
  isLegal: 1,
  createdAt: 1,
  yearBuilt: 1,
  roomCount: 1,
  hasFurniture: 1,
  isHouse: 1,
  latitude: 1,
  longitude: 1,
  postalCode: 1,
}

const toDate = (value: unknown): Date | null => {
  if (value == null) return null
  const date = value instanceof Date ? value : new Date(value as string)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * Une annonce antérieure à la première période connue n'a pas de barème à
 * appliquer : on la laisse telle quelle plutôt que de retomber sur le dernier
 * fichier (ce que fait `getJsonPath` pour une date non couverte).
 * Après la dernière période, le dernier barème connu s'applique.
 */
export const isDateCoveredByPeriods = (
  mainCity: AvailableMainCities,
  date: Date,
): boolean => {
  const periods = rentControlPeriods(mainCity)
  const covered = periods.some((period) => isDateInPeriod(period, date))
  if (covered) return true

  const lastStart = periods[periods.length - 1]?.start
  return !lastStart || date >= new Date(lastStart)
}

/**
 * Les quartiers parisiens ont un nom libre ; ailleurs le libellé est
 * « Zone <n> ». Un ancien bug a laissé des `district` parisiens sur des
 * annonces d'autres villes : on les ignore pour retomber sur le code postal.
 */
const isUsableDistrictName = (mainCity: string, district: string): boolean => {
  if (!district) return false
  if (mainCity === 'paris') return true
  return /^Zone\s+\S+$/i.test(district)
}

export const infoToFilterFromRent = (
  doc: RentDocument,
  createdAt: Date,
): InfoToFilter => {
  const lat = Number(doc.latitude)
  const lng = Number(doc.longitude)
  const coordinates =
    doc.latitude != null &&
    doc.longitude != null &&
    Number.isFinite(lat) &&
    Number.isFinite(lng)
      ? { lat, lng }
      : null

  return {
    roomCount: doc.roomCount ?? null,
    hasFurniture: doc.hasFurniture ?? null,
    postalCode: doc.postalCode ?? null,
    coordinates,
    blurryCoordinates: null,
    city: doc.city as AvailableCities,
    yearBuilt: doc.yearBuilt ? [...doc.yearBuilt] : null,
    districtName: isUsableDistrictName(doc.mainCity, doc.district)
      ? doc.district
      : undefined,
    isHouse: doc.isHouse ?? null,
    rentalStartDate: createdAt,
  }
}

/**
 * Rejoue le filtre d'encadrement avec le barème en vigueur à la date de
 * l'annonce (`createdAt`) et calcule le loyer maximal autorisé pour la surface.
 */
export async function recalculateRent(
  doc: RentDocument,
): Promise<RentRecalculation> {
  const mainCity = doc.mainCity as AvailableMainCities
  if (!mainCity || !CITIES[mainCity]) {
    return { status: 'invalid', reason: 'mainCity' }
  }

  const createdAt = toDate(doc.createdAt)
  if (!createdAt) return { status: 'invalid', reason: 'createdAt' }

  const surface = Number(doc.surface)
  if (!Number.isFinite(surface) || surface <= 0) {
    return { status: 'invalid', reason: 'surface' }
  }

  const price = Number(doc.priceExcludingCharges)
  if (!Number.isFinite(price)) {
    return { status: 'invalid', reason: 'priceExcludingCharges' }
  }

  if (!isDateCoveredByPeriods(mainCity, createdAt)) {
    return { status: 'out-of-period' }
  }

  const info = infoToFilterFromRent(doc, createdAt)
  const findWith = (candidate: InfoToFilter) =>
    new FilterFactory(mainCity).currentEncadrementFilter(candidate).find()

  let filtered = await findWith(info)

  // Filet de sécurité si le nom officiel de la commune dans le geojson diffère
  // encore du libellé `classic-cities` : la zone suffit à retrouver le barème.
  if (!filtered && info.districtName && mainCity !== 'paris' && info.city) {
    filtered = await findWith({ ...info, city: null })
  }

  // Si le district stocké ne correspond plus à aucune zone du geojson, on
  // retente comme le pipeline live : coordonnées / code postal.
  if (!filtered && info.districtName && (info.coordinates || info.postalCode)) {
    const districts = await new DistrictFilterFactory(mainCity)
      .currentDistrictFilter({
        coordinates: info.coordinates,
        city: info.city,
        postalCode: info.postalCode,
        districtName: info.districtName,
      })
      .getDistricts()

    if (!districts.length) {
      filtered = await findWith({ ...info, districtName: undefined })
    }
  }

  if (!filtered) return { status: 'unmatched' }

  const maxPrice = roundNumber(filtered.maxPrice * surface)
  if (maxPrice == null) return { status: 'invalid', reason: 'maxPrice' }

  return {
    status: 'computed',
    maxPrice,
    isLegal: price <= maxPrice,
    district: filtered.districtName ?? doc.district,
  }
}

const buildMongoFilter = (
  options: RecalculationOptions,
): Record<string, unknown> => {
  const filter: Record<string, unknown> = {}

  if (options.mainCity) {
    filter.mainCity = options.mainCity
  } else if (options.fakeOnly) {
    filter.mainCity = { $in: getFakeCities() }
  }

  if (options.since || options.until) {
    const range: Record<string, Date> = {}
    if (options.since) range.$gte = options.since
    if (options.until) range.$lte = options.until
    filter.createdAt = range
  }

  return filter
}

/**
 * Parcourt la collection `rents` par lots et recalcule `maxPrice` / `isLegal`
 * (et `district` si le libellé a changé). `apply` à false : dry-run, aucune
 * écriture.
 */
export async function recalculateRents(
  options: RecalculationOptions = {},
): Promise<RecalculationStats> {
  const stats = emptyStats()
  const batchSize = options.batchSize ?? 500
  const maxExamples = options.maxExamples ?? 20
  const maxIssues = options.maxIssues ?? 20
  const recordIssue = (
    doc: RentDocument,
    status: RecalculationIssueStatus,
    reason?: string,
  ) => {
    if (stats.issues.length >= maxIssues) return
    stats.issues.push({
      id: doc.id,
      website: doc.website,
      mainCity: doc.mainCity,
      district: doc.district,
      createdAt: toDate(doc.createdAt),
      status,
      isHouse: doc.isHouse ?? null,
      ...(reason ? { reason } : {}),
    })
  }
  const filter = buildMongoFilter(options)
  let skip = 0

  while (true) {
    const remaining =
      options.limit != null ? options.limit - stats.scanned : batchSize
    if (remaining <= 0) break
    const size = Math.min(batchSize, remaining)

    const docs = (await Rent.find(filter, PROJECTION, {
      sort: { _id: 1 },
      skip,
      limit: size,
    })) as RentDocument[]

    if (!docs.length) break

    for (const doc of docs) {
      stats.scanned += 1

      let outcome: RentRecalculation
      try {
        outcome = await recalculateRent(doc)
      } catch (error) {
        stats.errors += 1
        options.onError?.(doc, error)
        continue
      }

      if (outcome.status === 'invalid') {
        stats.invalid += 1
        recordIssue(doc, 'invalid', outcome.reason)
        continue
      }
      if (outcome.status === 'out-of-period') {
        stats.outOfPeriod += 1
        recordIssue(doc, 'out-of-period')
        continue
      }
      if (outcome.status === 'unmatched') {
        stats.unmatched += 1
        recordIssue(doc, 'unmatched')
        continue
      }

      const districtChanged =
        !!outcome.district && outcome.district !== doc.district
      const changed =
        outcome.maxPrice !== doc.maxPrice ||
        outcome.isLegal !== doc.isLegal ||
        districtChanged

      if (!changed) {
        stats.unchanged += 1
        continue
      }

      stats.changed += 1
      stats.changesByMainCity[doc.mainCity] =
        (stats.changesByMainCity[doc.mainCity] ?? 0) + 1
      if (stats.examples.length < maxExamples) {
        stats.examples.push({
          id: doc.id,
          website: doc.website,
          mainCity: doc.mainCity,
          district: doc.district,
          createdAt: toDate(doc.createdAt),
          before: { maxPrice: doc.maxPrice, isLegal: doc.isLegal },
          after: { maxPrice: outcome.maxPrice, isLegal: outcome.isLegal },
        })
      }

      if (options.apply) {
        try {
          await Rent.updateOne(
            { _id: (doc as unknown as { _id: unknown })._id },
            {
              $set: {
                maxPrice: outcome.maxPrice,
                isLegal: outcome.isLegal,
                ...(districtChanged ? { district: outcome.district } : {}),
              },
            },
          )
        } catch (error) {
          stats.errors += 1
          options.onError?.(doc, error)
        }
      }
    }

    skip += docs.length
    options.onBatch?.(stats)
    if (docs.length < size) break
  }

  return stats
}
