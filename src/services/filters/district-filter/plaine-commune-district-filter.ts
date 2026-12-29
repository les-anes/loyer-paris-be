import { DistrictItemProperties } from '@interfaces/shared'
import { AvailableMainCities } from '@services/city-config/main-cities'
import { DistrictFilterParent } from './district-filter-parent'
import { PlaineCommuneDistrictItemProperties } from '@interfaces/plaine-commune'
import { PlaineCommuneGeojson } from '@db/db'
import { Zone, ZoneDocument } from '@db/zone.model'

export class PlaineCommuneDistrictFilter extends DistrictFilterParent {
  GeojsonCollection = PlaineCommuneGeojson
  mainCity: AvailableMainCities = 'plaineCommune'

  async getDistricts(): Promise<ZoneDocument[]> {
    return super.getDistricts() as Promise<ZoneDocument[]>
  }

  digZoneInProperties(data: DistrictItemProperties): string {
    return `Zone ${(data as PlaineCommuneDistrictItemProperties).Zone}`
  }

  digCityInProperties(data: PlaineCommuneDistrictItemProperties): string {
    return data.NOM_COM
  }

  protected async getDistrictFromName(): Promise<Zone[]> {
    const zone: number = +this.districtName.match(/\d+/)[0]

    const filter = {
      'properties.Zone': zone.toString(),
    }

    if (this.cityName) {
      filter['properties.NOM_COM'] = { $regex: this.cityName, $options: 'i' }
    }

    const districts = await this.GeojsonCollection.find(filter)

    return districts?.length ? (districts as Zone[]) : []
  }

  protected async getDistrictsFromPostalCode(): Promise<Zone[]> {
    if (!this.postalCode) return []

    const districts = await this.GeojsonCollection.find({
      'properties.CODE_POST': +this.postalCode,
    })
    return districts?.length ? (districts as Zone[]) : []
  }

  protected async getDistrictsFromCity(): Promise<Zone[]> {
    if (!this.cityName) return []

    const districts = await this.GeojsonCollection.find({
      'properties.NOM_COM': { $regex: this.cityName, $options: 'i' },
    })

    return districts?.length ? (districts as Zone[]) : []
  }
}
