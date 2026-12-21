import { Ad } from '@interfaces/ad'
import { Coordinate, AddressItem } from '@interfaces/shared'
import { AvailableCities } from '@services/city-config/classic-cities'
import { regexString } from '@services/helpers/regex'
import * as cleanup from '@services/helpers/cleanup'
import { DataGouvAddressItem } from '@interfaces/address'
import { runtime } from '@core/runtime'
import { Geocoder } from '@core/geocoder'
import { GeocoderUnavailable } from '@core/errors'
import { ERROR_CODE } from '@services/api/errors'

export class AddressService {
  private city: AvailableCities
  private postalCode: string
  private ad: Ad
  coordinates: Coordinate
  blurryCoordinates: Coordinate

  constructor(city: AvailableCities, postalCode: string, ad: Ad) {
    this.city = city
    this.postalCode = postalCode
    this.ad = ad
  }

  static async getAddresses(
    city: AvailableCities,
    query: string,
  ): Promise<DataGouvAddressItem[]> {
    return runtime
      .runPromise(Geocoder.use((g) => g.complete(city, query)))
      .catch((e: GeocoderUnavailable) => {
        // Contrat historique : objet jeté {error, msg, status} lu par ApiErrorsService
        throw Object.assign(new Error(e.msg, { cause: e }), {
          error: ERROR_CODE.ApiAdresseError,
          msg: e.msg,
          status: e.status,
        })
      })
  }

  async getAddress(): Promise<[string, Coordinate, Coordinate]> {
    const tab = [this.ad.address, this.ad.title, this.ad.description].filter(
      Boolean,
    )

    for (const text of tab) {
      const result = await this.digForAddressInText(
        this.city,
        this.postalCode,
        text,
      )
      if (result) {
        const coord = this.getCoordinate()
        const blurryCoord = this.getCoordinate(true)
        return [result, coord, blurryCoord]
      }
    }
    return [null, null, null]
  }

  private async digForAddressInText(
    city: AvailableCities,
    postalCode: string,
    text: string,
  ): Promise<string> {
    const addressRe = new RegExp(regexString('address'))
    const addressesFromRegex = text.match(addressRe) as string[]
    if (addressesFromRegex?.length) {
      const addressesQueries = this.querifyAddresses(city, addressesFromRegex)

      const result: {
        item: AddressItem
        score: number
        streetNumber: string
      }[] = (
        await Promise.all(
          addressesQueries.map(async (query) => {
            return await this.getAddressCompleted(city, query)
          }),
        )
      )
        .flat()
        .filter((r) => (postalCode ? r.item.postalCode === postalCode : true))
        .sort((a, b) => b.score - a.score)

      if (result?.length) {
        this.setCoordinates(result[0].item.coordinate, result[0].streetNumber)
        return result[0].streetNumber
          ? cleanup
              .string(result[0].item.address)
              .replace(/^\d+(b|t)?/g, result[0].streetNumber.toString())
          : cleanup
              .string(result[0].item.address)
              .replace(/^\d+(b|t)?/g, '')
              .trim()
      } else {
        return null
      }
    } else {
      return null
    }
  }

  private querifyAddresses(
    city: AvailableCities,
    addressesFromRegex: string[],
  ): string[] {
    return addressesFromRegex
      .map((a) => cleanup.address(a, city) ?? null)
      .filter(Boolean)
  }

  protected async getAddressCompleted(
    city: AvailableCities,
    query: string,
  ): Promise<
    {
      item: AddressItem
      score: number
      streetNumber: string
    }[]
  > {
    if (!query) {
      // [] et non null : les appelants font .flat().filter(r => r.item…)
      return []
    }

    const result: DataGouvAddressItem[] = await AddressService.getAddresses(
      city,
      query,
    )

    return result
      ? result.map((r: DataGouvAddressItem) => ({
          item: {
            address: r.properties.name,
            postalCode: r.properties.postcode,
            coordinate: {
              lng: +r.geometry?.coordinates[0],
              lat: +r.geometry?.coordinates[1],
            },
          },
          score: r.properties.score,
          streetNumber: cleanup.streetNumber(query)?.toString(),
        }))
      : []
  }

  private setCoordinates(coord: Coordinate, streetNumber: string): void {
    if (streetNumber) {
      this.coordinates = { ...coord }
    } else {
      this.blurryCoordinates = { ...coord }
    }
  }

  private getCoordinate(blurry = false): Coordinate {
    // != null et non truthy : 0 est une coordonnée valide (LPB-3 finding 5),
    // seul null/undefined écarte la position fournie par l'annonce.
    const coordinatesFromAd =
      this.ad.coord?.lng != null && this.ad.coord?.lat != null
        ? {
            lng: this.ad.coord.lng,
            lat: this.ad.coord.lat,
          }
        : null

    if (
      coordinatesFromAd?.lng.toString().length > 9 &&
      coordinatesFromAd?.lat.toString().length > 9
    ) {
      return coordinatesFromAd
    } else {
      if (blurry) {
        return this.blurryCoordinates || coordinatesFromAd
      } else {
        return this.coordinates || coordinatesFromAd
      }
    }
  }
}
