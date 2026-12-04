import { Effect } from 'effect'
import { Ad, CleanAd, FilteredResult } from '@interfaces/ad'
import { Body } from '@interfaces/scrap-mapping'
import { ERROR_CODE } from '@services/api/errors'
import { SerializerService } from '@services/api/serializer'
import { getMainCity, isFake } from '@services/city-config/city-selectors'
import { CityFilter } from '@services/filters/city-filter'
import { DigService } from '@services/diggers/dig'
import { FilterFactory } from '@services/filters/encadrement-filter/filter-factory'
import { getPriceExcludingCharges } from '@services/helpers/charges'
import { roundNumber } from '@services/helpers/round-number'
import { AvailableCities } from '@services/city-config/classic-cities'
import { WebsiteType } from '@services/websites/website'
import { AdRejected, fromThrown } from './errors'
import { Notifier, Rents } from './services'

const attempt = <A>(operation: string, f: () => Promise<A> | A) =>
  Effect.tryPromise({
    try: async () => f(),
    catch: (e) => fromThrown(operation, e),
  })

/**
 * Seam : (site, body, mapping) → annonce sérialisée.
 * Remplace Website.analyse/digData : plus de `res`, erreurs typées, effets de bord
 * (persistance, Slack) derrière Rents / Notifier.
 */
export const analyse = Effect.fn('Website.analyse')(function* (
  website: WebsiteType,
  body: Body,
  mapping: () => Promise<Ad>,
) {
  const ad = yield* attempt('mapping', mapping)
  const url = yield* attempt('url', () => body.url && new URL(body.url))
  const cleanUrl = url && `${url.origin}${url.pathname}`
  const rents = yield* Rents
  const notifier = yield* Notifier

  /** digData joignait l'annonce incomplète à toute erreur du pipeline. */
  const withIncompleteAd = (e: AdRejected): AdRejected =>
    new AdRejected({
      ...e,
      incompleteAd: { id: ad.id, website, url: cleanUrl, city },
    })

  let city: AvailableCities | null = null
  const pipeline = Effect.gen(function* () {
    city = yield* attempt('city', () => new CityFilter(ad.cityLabel).findCity())
    const mainCity = getMainCity(city)
    const cleanAd: CleanAd = yield* attempt('dig', () =>
      new DigService(ad).digInAd(city),
    )
    if (cleanAd.colocation) {
      return yield* new AdRejected({
        code: ERROR_CODE.Colocation,
        msg: 'colocation found',
        status: 400,
        incomplete: true,
      })
    }
    const filtered: FilteredResult | undefined = yield* attempt('filter', () =>
      new FilterFactory(mainCity).currentEncadrementFilter(cleanAd).find(),
    )
    if (!filtered) {
      return yield* new AdRejected({
        code: ERROR_CODE.Filter,
        msg: 'no match found',
        status: 422,
        incomplete: true,
      })
    }
    const maxAuthorized = roundNumber(filtered.maxPrice * cleanAd.surface)
    const priceExcludingCharges = getPriceExcludingCharges(
      cleanAd.price,
      cleanAd.charges,
      cleanAd.hasCharges,
    )
    const isLegal = priceExcludingCharges <= maxAuthorized
    yield* rents.save({
      id: cleanAd.id,
      address: cleanAd.address,
      city: cleanAd.city,
      mainCity,
      district: filtered.districtName,
      isFake: isFake(mainCity),
      dpe: cleanAd.dpe,
      rentComplement: cleanAd.rentComplement,
      hasFurniture: cleanAd.hasFurniture,
      isHouse: cleanAd.isHouse,
      postalCode: cleanAd.postalCode,
      price: cleanAd.price,
      renter: cleanAd.renter,
      roomCount: cleanAd.roomCount,
      stations: cleanAd.stations,
      surface: cleanAd.surface,
      yearBuilt: cleanAd.yearBuilt,
      isLegal,
      latitude: cleanAd.coordinates?.lat,
      longitude: cleanAd.coordinates?.lng,
      maxPrice: maxAuthorized,
      priceExcludingCharges,
      website,
      url: cleanUrl,
    })
    return new SerializerService(
      { ...cleanAd, isLegal, maxAuthorized, priceExcludingCharges },
      filtered,
    ).serialize()
  })

  return yield* pipeline.pipe(
    Effect.mapError((e) => (e._tag === 'AdRejected' ? withIncompleteAd(e) : e)),
    Effect.tapError((e) =>
      e._tag !== 'AdRejected'
        ? Effect.void
        : Effect.gen(function* () {
            if (e.code === ERROR_CODE.BadLocation) {
              yield* notifier.send('#bad-location', `${website} : ${e.msg}`)
            }
            yield* rents.saveIncomplete(
              { id: ad.id, website, url: cleanUrl, city },
              e,
            )
          }),
    ),
  )
})
