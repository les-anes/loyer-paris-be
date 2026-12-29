import fs from 'fs'
import path from 'path'
import { afterAll, describe, expect, it } from 'vitest'
import { InfoToFilter } from '@interfaces/ad'
import { Zone, ZoneDocument } from '@db/zone.model'
import { FakeFilter } from '@services/filters/encadrement-filter/fake-filter'
import { getJsonPath } from '@services/filters/encadrement-filter/json-path'
import { closeDbConnections } from '@test-utils/website-test-harness'
import {
  getFakeCities,
  getMainCityList,
  rentControlPeriods,
} from '../city-selectors'

afterAll(closeDbConnections)

const EPOQUES = [
  '',
  'avant 1946',
  '1946-1970',
  '1971-1990',
  '1991-2005',
  'apres 2005',
]
const PIECES = ['', '1P', '2P', '3P', '4P+']

const jsonDataPath = (file: string) =>
  path.resolve(process.cwd(), 'json-data', file)
const yearOf = (file: string) => file.match(/_(\d{4})\.json$/)?.[1]

const filesCache = new Map<string, Record<string, string>[]>()
const readFile = (file: string): Record<string, string>[] => {
  if (!filesCache.has(file)) {
    filesCache.set(
      file,
      JSON.parse(fs.readFileSync(jsonDataPath(file), 'utf8')) as Record<
        string,
        string
      >[],
    )
  }
  return filesCache.get(file)
}

const toNumber = (value: string) => Number(String(value).replace(',', '.'))

describe('encadrements — config et fichiers', () => {
  it('chaque ville déclare au moins une période', () => {
    for (const city of getMainCityList()) {
      expect(rentControlPeriods(city).length).toBeGreaterThan(0)
    }
  })

  it('tous les fichiers référencés existent dans json-data', () => {
    const missing = getMainCityList().flatMap((city) =>
      rentControlPeriods(city)
        .map((period) => period.file)
        .filter((file) => !fs.existsSync(jsonDataPath(file))),
    )

    expect(missing).toEqual([])
  })
})

describe.each(getFakeCities())('fake city — %s', (city) => {
  const periods = rentControlPeriods(city)

  it('périodes annuelles 01/01 → 31/12, contiguës et alignées sur le nom du fichier', () => {
    const years = periods.map((period) => {
      const year = yearOf(period.file)
      expect(year).toBeDefined()
      expect(period.start).toBe(`${year}-01-01`)
      expect(period.end).toBe(`${year}-12-31`)

      return Number(year)
    })

    expect(years).toEqual([...years].sort((a, b) => a - b))
    expect(years).toEqual(
      Array.from({ length: years.length }, (_, i) => years[0] + i),
    )
  })

  it('la date du bail sélectionne le fichier du millésime', () => {
    for (const period of periods) {
      const year = yearOf(period.file)

      expect(getJsonPath(city, new Date(`${year}-06-01`))).toBe(
        `json-data/${period.file}`,
      )
    }

    expect(getJsonPath(city, null)).toBe(
      `json-data/${periods[periods.length - 1].file}`,
    )
  })

  it('chaque millésime porte les lignes de son année et de son zonage', () => {
    for (const period of periods) {
      const year = yearOf(period.file)
      const rows = readFile(period.file)

      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows) {
        expect(row.Data_year).toBe(year)
        expect(row.zone).toMatch(/^\d+$/)
        expect(Number(row.Zone_calcul.split('.').pop())).toBe(Number(row.zone))
        expect(['Appartement', 'Maison']).toContain(row.Type_habitat)
        expect(EPOQUES).toContain(row.epoque_construction_homogene)
        expect(PIECES).toContain(row.nombre_pieces_homogene)

        const median = toNumber(row.loyer_median)
        expect(median).toBeGreaterThan(0)
        expect(toNumber(row.loyer_median_min)).toBeLessThanOrEqual(median)
        expect(toNumber(row.loyer_median_max)).toBeGreaterThanOrEqual(median)
        expect(row.nombre_observations).toMatch(/^\d+$/)
      }
    }
  })

  it('le dernier millésime est sans doublon et borné à −30 % / +20 %', () => {
    const lastFile = periods[periods.length - 1].file
    const rows = readFile(lastFile)
    const keys = rows.map((row) =>
      [
        row.zone,
        row.Type_habitat,
        row.epoque_construction_homogene,
        row.nombre_pieces_homogene,
      ].join('|'),
    )

    expect(new Set(keys).size).toBe(rows.length)
    for (const row of rows) {
      const median = toNumber(row.loyer_median)

      expect(
        Math.abs(toNumber(row.loyer_median_min) - median * 0.7),
      ).toBeLessThan(0.011)
      expect(
        Math.abs(toNumber(row.loyer_median_max) - median * 1.2),
      ).toBeLessThan(0.011)
    }
  })

  it('FakeFilter charge et filtre le dernier millésime', async () => {
    const lastFile = periods[periods.length - 1].file
    const zone = readFile(lastFile)[0].zone

    class Probe extends FakeFilter {
      protected async districtsMatched(): Promise<Zone[]> {
        return [
          { properties: { zone } },
        ] as unknown as ZoneDocument[] as unknown as Zone[]
      }
    }

    const filter = new Probe(city, {
      roomCount: null,
      hasFurniture: null,
      postalCode: null,
      coordinates: null,
      blurryCoordinates: null,
      city,
      yearBuilt: null,
      isHouse: null,
    } as unknown as InfoToFilter)

    const results = await filter.filter()

    expect(results.length).toBeGreaterThan(0)
    for (const result of results) {
      expect(result.minPrice).toBeLessThan(result.refPrice)
      expect(result.refPrice).toBeLessThan(result.maxPrice)
    }
  })
})
