import { Zone, ZoneDocument } from '@db/zone.model'
import { ZoneCollection } from '@db/db'
import {
  Coordinate,
  DefaultDistrictItemProperties,
  DistrictItemProperties,
} from '@interfaces/shared'
import { AvailableCities } from '@services/city-config/classic-cities'
import {
  isOnlyOneCity,
  label as cityLabel,
} from '@services/city-config/city-selectors'
import { AvailableMainCities } from '@services/city-config/main-cities'

export class DistrictFilterParent {
  mainCity: AvailableMainCities = null
  GeojsonCollection: ZoneCollection = null
  city: AvailableCities = null
  coordinates: Coordinate = null
  postalCode: string = null
  districtName: string = null

  constructor({
    coordinates,
    city,
    postalCode,
    districtName,
  }: {
    coordinates?: Coordinate
    city?: AvailableCities
    postalCode?: string
    districtName?: string
  }) {
    this.coordinates = coordinates
    this.city = city
    this.postalCode = postalCode
    this.districtName = districtName
  }

  /**
   * Les clés `classic-cities` sont normalisées (« baziege », « courneuve »)
   * alors que les geojson portent le nom officiel (« Baziège », « La Courneuve »).
   */
  protected get cityName(): string | null {
    return this.city ? cityLabel(this.city) : null
  }

  digZoneInProperties(data: DistrictItemProperties): string {
    return `Zone ${
      /^\d+$/.test((data as DefaultDistrictItemProperties).zone)
        ? +(data as DefaultDistrictItemProperties).zone
        : (data as DefaultDistrictItemProperties).zone
    }`
  }

  digCityInProperties(data: DistrictItemProperties): string {
    return (data as DefaultDistrictItemProperties).city
  }

  buildGroupBy(_elem: string): string {
    return null
  }

  async getFirstDistrict(): Promise<ZoneDocument> {
    return (await this.getDistricts())[0] as ZoneDocument
  }

  async getDistricts(): Promise<Zone[]> {
    if (this.districtName) {
      return this.getDistrictFromName()
    }

    const strategies = [
      () =>
        this.getDistrictFromCoordinate(
          this.coordinates?.lat,
          this.coordinates?.lng,
        ),
      () => this.getDistrictsFromPostalCode(),
      () => this.getDistrictsFromCity(),
      () => this.getDistrictsFromMainCity(),
    ]

    for (const strategy of strategies) {
      const result = await strategy()

      // Cas particulier pour getDistrictFromCoordinate qui peut retourner null
      if (Array.isArray(result) && result.length > 0) {
        return result
      }

      if (!Array.isArray(result) && result !== null) {
        return result
      }
    }

    // Par sécurité, fallback si toutes les stratégies échouent
    return []
  }

  protected async getDistrictFromName(): Promise<Zone[]> {
    const zone: number = +this.districtName.match(/\d+/)[0]

    const filter = {
      'properties.zone': zone.toString(),
    }

    if (this.cityName) {
      filter['properties.city'] = { $regex: this.cityName, $options: 'i' }
    }

    const districts = await this.GeojsonCollection.find(filter)

    return districts?.length ? districts : []
  }

  protected async getDistrictsFromPostalCode(): Promise<Zone[]> {
    if (!this.postalCode) return []

    const districts = await this.GeojsonCollection.find({
      'properties.postalCode': this.postalCode.toString(),
    })

    return districts?.length ? districts : []
  }

  protected async getDistrictsFromCity(): Promise<Zone[]> {
    if (!this.city) return []

    if (isOnlyOneCity(this.mainCity)) {
      return (await this.GeojsonCollection.find({})) as Zone[]
    } else {
      const districts = await this.GeojsonCollection.find({
        'properties.city': { $regex: this.cityName, $options: 'i' },
      })

      return districts?.length ? districts : []
    }
  }

  protected async getDistrictsFromMainCity(): Promise<ZoneDocument[]> {
    return await this.GeojsonCollection.find({})
  }

  private async getDistrictFromCoordinate(
    lat: number,
    lng: number,
  ): Promise<ZoneDocument[]> {
    if (!lat || !lng) return null

    const district = await this.GeojsonCollection.findOne({
      geometry: {
        $geoIntersects: {
          $geometry: {
            type: 'Point',
            coordinates: [lng, lat],
          },
        },
      },
    })

    return district ? [district] : []
  }
}
