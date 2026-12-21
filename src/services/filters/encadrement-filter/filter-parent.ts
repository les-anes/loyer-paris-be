import { Zone, ZoneDocument, ZoneProperties } from '@db/zone.model'
import { FilteredResult, InfoToFilter } from '@interfaces/ad'
import {
  Coordinate,
  DefaultEncadrementItem,
  EncadrementItem,
} from '@interfaces/shared'
import {
  dateBuiltRange,
  canHaveHouse,
} from '@services/city-config/city-selectors'
import { AvailableMainCities } from '@services/city-config/main-cities'
import { DistrictFilterFactory } from '@services/filters/district-filter/district-filter-factory'
import { YearBuiltService } from '@services/helpers/year-built'
import { Cache, Duration, Effect } from 'effect'
import * as fs from 'fs'
import { getJsonPath } from './json-path'

// Remplace @Memoize() : un arrêté est lu une fois par fichier, gardé 24 h.
const rangeRentsCache = Effect.runSync(
  Cache.make<string, EncadrementItem[], Error>({
    capacity: 64,
    timeToLive: Duration.hours(24),
    lookup: (jsonPath) =>
      Effect.try({
        try: () =>
          JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as EncadrementItem[],
        catch: (err) =>
          new Error(
            `arrêté illisible : ${jsonPath} (${(err as Error).message})`,
          ),
      }),
  }),
)

export abstract class FilterParent {
  infoToFilter: InfoToFilter = null
  mainCity: AvailableMainCities
  rangeTime: string[] = ['avant 1946', '1946-1970', '1971-1990', 'apres 1990']

  constructor(infoToFilter: InfoToFilter) {
    this.infoToFilter = infoToFilter
  }

  async filter(): Promise<FilteredResult[]> {
    const rentList = await this.filterRents()
    return await this.mappingResult(rentList)
  }

  async find(): Promise<FilteredResult> {
    const rentList = await this.filter()

    // Pire cas ASSUMÉ (décision métier, LPB-3 finding 3 — wontfix, ADR 0004) :
    // quand plusieurs barèmes correspondent (zone incertaine), on retient le
    // maxPrice le PLUS ÉLEVÉ. Une annonce n'est déclarée illégale que si son
    // loyer dépasse même le barème le plus permissif applicable : bénéfice du
    // doute à l'annonceur, pour ne pas l'accuser à tort (name & shame).
    // Ne pas passer au MIN (barème le plus restrictif) sans décision métier.
    const worstCase = rentList.length
      ? rentList.reduce((prev, current) =>
          prev.maxPrice > current.maxPrice ? prev : current,
        )
      : null

    return worstCase
  }

  rangeTimeToUniversalRangeTime(rangeTime: string): [number, number] {
    const index = this.rangeTime.indexOf(rangeTime)

    if (index === -1) {
      return null
    }

    return dateBuiltRange(this.mainCity)[index]
  }

  protected async districtsMatched(): Promise<Zone[]> {
    const districtFilterFactory = new DistrictFilterFactory(this.mainCity)
    return await districtFilterFactory
      .currentDistrictFilter({
        coordinates: this.getCoordinate(),
        city: this.infoToFilter.city,
        postalCode: this.infoToFilter.postalCode,
        districtName: this.infoToFilter.districtName,
      })
      .getDistricts()
  }

  protected dateRangeMatched(): string[] {
    return new YearBuiltService(
      this.rangeTime,
      dateBuiltRange(this.mainCity),
    ).getDateRangeFromYearBuilt(this.infoToFilter.yearBuilt)
  }

  protected async isDistrictMatch(
    districtsMatched: ZoneDocument[],
    rangeRent: EncadrementItem,
  ): Promise<boolean> {
    return districtsMatched?.length
      ? districtsMatched
          .map((district) => +(district.properties as ZoneProperties).zone)
          .includes(+(rangeRent as DefaultEncadrementItem).zone)
      : false
  }

  protected async isYearBuiltMatch(
    rangeRent: EncadrementItem,
  ): Promise<boolean> {
    const dateRange = this.dateRangeMatched()
    return dateRange?.length
      ? dateRange.includes(
          (rangeRent as DefaultEncadrementItem).annee_de_construction,
        )
      : true
  }

  protected async isRoomCountMatch(
    rangeRent: EncadrementItem,
  ): Promise<boolean> {
    return this.infoToFilter.roomCount
      ? +this.infoToFilter.roomCount < 4
        ? +(rangeRent as DefaultEncadrementItem).nombre_de_piece ===
          +this.infoToFilter.roomCount
        : (rangeRent as DefaultEncadrementItem).nombre_de_piece === '4 et plus'
      : true
  }

  protected async isHasFurnitureMatch(
    rangeRent: EncadrementItem,
  ): Promise<boolean> {
    return this.infoToFilter.hasFurniture != null
      ? this.infoToFilter.hasFurniture
        ? (rangeRent as DefaultEncadrementItem).meuble
        : !(rangeRent as DefaultEncadrementItem).meuble
      : true
  }

  protected async isHasHouseMatch(
    rangeRent: EncadrementItem,
  ): Promise<boolean> {
    if (!canHaveHouse(this.mainCity)) return true

    return this.infoToFilter.isHouse != null
      ? this.infoToFilter.isHouse
        ? (rangeRent as DefaultEncadrementItem).maison
        : !(rangeRent as DefaultEncadrementItem).maison
      : true
  }

  protected async filterRents(): Promise<EncadrementItem[]> {
    const districtsMatched: ZoneDocument[] =
      (await this.districtsMatched()) as ZoneDocument[]

    const rangeRents = this.rangeRentsJson() as DefaultEncadrementItem[]
    return (
      await Promise.all(
        rangeRents.map(async (rangeRent) => ({
          value: rangeRent,
          include:
            (await this.isDistrictMatch(districtsMatched, rangeRent)) &&
            (await this.isYearBuiltMatch(rangeRent)) &&
            (await this.isRoomCountMatch(rangeRent)) &&
            (await this.isHasFurnitureMatch(rangeRent)) &&
            (await this.isHasHouseMatch(rangeRent)),
        })),
      )
    )
      .filter(
        (v: { value: DefaultEncadrementItem; include: boolean }) => v.include,
      )
      .map(({ value }) => value)
  }

  protected async mappingResult(
    rentList: EncadrementItem[],
  ): Promise<FilteredResult[]> {
    return rentList
      .map((rent: DefaultEncadrementItem) => {
        const res = {
          maxPrice: +rent.prix_max.toString().replace(',', '.'),
          refPrice: +rent.prix_med.toString().replace(',', '.'),
          minPrice: +rent.prix_min.toString().replace(',', '.'),
          districtName: `Zone ${rent.zone}`,
          isFurnished: rent.meuble,
          roomCount: rent.nombre_de_piece,
          yearBuilt: rent.annee_de_construction,
        }

        if (canHaveHouse(this.mainCity)) {
          res['isHouse'] = rent.maison ? 'Maison' : null
        }

        return res
      })
      .sort((a, b) => {
        return (
          this.rangeTime.indexOf(a.yearBuilt) -
          this.rangeTime.indexOf(b.yearBuilt)
        )
      })
  }

  protected getCoordinate(): Coordinate {
    return !!this.infoToFilter.coordinates?.lat &&
      !!this.infoToFilter.coordinates?.lng
      ? this.infoToFilter.coordinates
      : !!this.infoToFilter.blurryCoordinates?.lat &&
          !!this.infoToFilter.blurryCoordinates?.lng
        ? this.infoToFilter.blurryCoordinates
        : null
  }

  protected rangeRentsJson(): EncadrementItem[] {
    const jsonPath = getJsonPath(
      this.mainCity,
      this.infoToFilter.rentalStartDate,
    )

    // On échoue bruyamment — un arrêté absent ou illisible doit se voir — mais
    // en nommant le fichier fautif, sinon l'erreur est un SyntaxError anonyme.
    // L'échec n'est PAS caché (invalide) : comme l'ancien @Memoize, un throw
    // n'est pas mémoisé, le prochain appel relit le fichier.
    return Effect.runSync(
      Effect.tapError(Cache.get(rangeRentsCache, jsonPath), () =>
        Cache.invalidate(rangeRentsCache, jsonPath),
      ),
    )
  }
}
