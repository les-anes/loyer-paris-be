import { Zone } from '@db/zone.model'
import { FilteredResult } from '@interfaces/ad'
import {
  ParisDistrictItemProperties,
  ParisEncadrementItem,
  ParisQuartierItem,
} from '@interfaces/paris'
import { AvailableMainCities } from '@services/city-config/main-cities'
import { FilterParent } from '@services/filters/encadrement-filter/filter-parent'
import { Cache, Duration, Effect } from 'effect'
import * as fs from 'fs'
import * as path from 'path'

const mappingQuartierZoneParisJson: ParisQuartierItem[] = JSON.parse(
  fs.readFileSync(
    path.join('json-data/encadrements_paris_quartiers.json'),
    'utf8',
  ),
)

// Remplace @Memoize() : le filtrage par quartiers est gardé 24 h par clé.
const parisZonesCache = Effect.runSync(
  Cache.make<string, ParisQuartierItem[]>({
    capacity: 256,
    timeToLive: Duration.hours(24),
    lookup: (key) => {
      const quartiersMatched = JSON.parse(key) as number[]
      return Effect.succeed(
        mappingQuartierZoneParisJson.filter((zoneRent) =>
          quartiersMatched.includes(zoneRent.id_quartier),
        ),
      )
    },
  }),
)

export class ParisFilter extends FilterParent {
  mainCity: AvailableMainCities = 'paris'
  rangeTime: string[] = ['Avant 1946', '1946-1970', '1971-1990', 'Après 1990']

  protected async isDistrictMatch(
    districtsMatched: Zone[],
    rangeRent: ParisEncadrementItem,
  ): Promise<boolean> {
    const zones = this.getParisZones(districtsMatched)
    // Sans zone résolue, on échoue franchement (false) comme FilterParent :
    // laisser passer tous les barèmes faisait planter le .map() final sur
    // zones.find(...).nom_quartier (TypeError) — LPB-3 finding 2.
    return zones?.length
      ? zones.some((zoneRent) => zoneRent.id_zone === rangeRent.id_zone)
      : false
  }

  protected async isRoomCountMatch(
    rangeRent: ParisEncadrementItem,
  ): Promise<boolean> {
    return this.infoToFilter.roomCount
      ? +this.infoToFilter.roomCount < 4
        ? +rangeRent.piece === +this.infoToFilter.roomCount
        : rangeRent.piece.toString() === '4 et plus'
      : true
  }

  protected async isYearBuiltMatch(
    rangeRent: ParisEncadrementItem,
  ): Promise<boolean> {
    const dateRange = this.dateRangeMatched()
    return dateRange?.length ? dateRange.includes(rangeRent.epoque) : true
  }

  async isHasFurnitureMatch(rangeRent: ParisEncadrementItem): Promise<boolean> {
    return this.infoToFilter.hasFurniture != null
      ? this.infoToFilter.hasFurniture
        ? !!rangeRent.meuble_txt.match(/^meubl/g)?.length
        : !!rangeRent.meuble_txt.match(/^non meubl/g)?.length
      : true
  }

  protected async filterRents(): Promise<
    (ParisEncadrementItem & { districtName: string })[]
  > {
    const target = this.infoToFilter.rentalStartDate ?? new Date()
    let currentYear = +target.getFullYear()
    if (target.getMonth() < 6) {
      currentYear -= 1
    }

    const rangeRents = this.rangeRentsJson() as ParisEncadrementItem[]
    const districtsMatched = await super.districtsMatched()
    const zones = this.getParisZones(districtsMatched)

    return (
      await Promise.all(
        rangeRents.map(async (rangeRent) => ({
          value: rangeRent,
          include:
            rangeRent.annee === currentYear &&
            (await this.isDistrictMatch(districtsMatched, rangeRent)) &&
            (await this.isYearBuiltMatch(rangeRent)) &&
            (await this.isRoomCountMatch(rangeRent)) &&
            (await this.isHasFurnitureMatch(rangeRent)) &&
            (await this.isHasHouseMatch(rangeRent)),
        })),
      )
    )
      .filter(
        (v: { value: ParisEncadrementItem; include: boolean }) => v.include,
      )
      .map(({ value }) => value)
      .map((rangeRent: ParisEncadrementItem) => {
        return {
          ...rangeRent,
          districtName: zones.find((zone) => zone.id_zone === rangeRent.id_zone)
            .nom_quartier,
        }
      })
  }

  protected async mappingResult(
    rentList: (ParisEncadrementItem & { districtName: string })[],
  ): Promise<FilteredResult[]> {
    return rentList
      .map((r) => ({
        maxPrice: +r.max,
        refPrice: +r.ref,
        minPrice: +r.min,
        districtName: r.districtName,
        isFurnished: !!r.meuble_txt.match(/^meubl/g),
        roomCount: r.piece.toString(),
        yearBuilt: r.epoque,
      }))
      .sort((a, b) => {
        return (
          this.rangeTime.indexOf(a.yearBuilt) -
          this.rangeTime.indexOf(b.yearBuilt)
        )
      })
  }

  private getParisZones(districtsMatched: Zone[]): ParisQuartierItem[] {
    if (!districtsMatched?.length) {
      return []
    }

    const key = JSON.stringify(
      districtsMatched.map(
        (district) => (district.properties as ParisDistrictItemProperties).c_qu,
      ),
    )
    return Effect.runSync(Cache.get(parisZonesCache, key))
  }
}
