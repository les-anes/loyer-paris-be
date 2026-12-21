import { Layer } from 'effect'
import type {
  DataGouvAddressItem,
  FinalDataGouvAddressItem,
} from '@interfaces/address'
import { AvailableCities } from '@services/city-config/classic-cities'
import {
  canHaveHouse,
  coordinates,
  dateBuiltRange,
  getCityList,
  getMainCity,
  isFake,
  label,
  rentControlPeriods,
  zones,
} from '@services/city-config/city-selectors'
import { AvailableMainCities } from '@services/city-config/main-cities'
import { ERROR_CODE } from '@services/api/errors'
import { queryParamValidator } from '@services/api/validations'
import { AddressService } from '@services/diggers/address-service'
import { DistrictsList } from '@services/districts/districts-list'
import { DistrictFilterFactory } from '@services/filters/district-filter/district-filter-factory'
import { PrettyLog } from '@services/helpers/pretty-log'
import { getRelevantAds } from '@services/shop/relevant-ads'
import { simulator } from '@services/simulator/simulator'
import { getChloroplethCitiesMap } from '@services/stats/chloropleth-cities-map'
import { getChloroplethMap } from '@services/stats/chloropleth-map'
import { getIsLegalVariation } from '@services/stats/is-legal-variation'
import { getLegalPerClassicRenter } from '@services/stats/legal-per-classic-renter'
import { getLegalPerDPE } from '@services/stats/legal-per-dpe'
import { getLegalPerRenter } from '@services/stats/legal-per-renter'
import { getLegalPerSurface } from '@services/stats/legal-per-surface'
import { getLegalPerWebsite } from '@services/stats/legal-per-website'
import { getMap } from '@services/stats/map'
import { getMapFrance } from '@services/stats/map-france'
import { getPriceDifference } from '@services/stats/price-difference'
import { getPriceVariation } from '@services/stats/price-variation'
import { getWelcomeText } from '@services/stats/welcome-text'
import { ZoneDocument } from '@db/zone.model'
import { legacyGet, type LegacyHandler } from './legacy-http'

// --- Handlers repris des anciens contrôleurs (mêmes routes/statuts/corps) ---

const getIsExtensionUpToDate: LegacyHandler = (req, res) => {
  const currentVersion = '6.1.1'
  const version = req.query.version as string
  res.json(currentVersion > version)
}

const getValidCityList: LegacyHandler = (req, res) => {
  const includeFake = req.query.includeFake === 'true'
  const result = getCityList().reduce(
    (prev, city: AvailableCities) => {
      const mainCity = getMainCity(city)
      if (!includeFake && isFake(mainCity)) return prev
      prev[city] = {
        mainCity,
        zones: zones(city),
        dateBuiltRange: dateBuiltRange(mainCity),
        hasHouse: canHaveHouse(mainCity),
        coordinates: coordinates(mainCity),
        rentControlPeriods: rentControlPeriods(mainCity),
        displayName: { city: label(city), mainCity: label(mainCity) },
      }
      return prev
    },
    {} as Record<string, unknown>,
  )
  res.json(result)
}

const getNeedCaptcha: LegacyHandler = (_req, res) => {
  res.status(200).json(false)
}

const getGeodata: LegacyHandler = async (req, res) => {
  PrettyLog.call(`-> ${req.baseUrl} getGeodata`, 'blue')
  const mainCity = req.params.city as AvailableMainCities
  const geodata = await new DistrictsList(mainCity).currentGeodata()
  res.json(geodata)
}

const getDistricts: LegacyHandler = async (req, res) => {
  PrettyLog.call(`-> ${req.baseUrl} getDistricts`, 'blue')
  const mainCity = req.params.city as AvailableMainCities
  const city = queryParamValidator(req.query.city as string) as AvailableCities
  if (!city) {
    res.status(403).send('missing params' as never)
    return
  }
  const districtsItems = await new DistrictsList(mainCity, {
    specificCity: city,
  }).districtElemWithGroupBy()
  res.json(districtsItems)
}

const getAddresses: LegacyHandler = async (req, res) => {
  PrettyLog.call(`-> ${req.baseUrl} getAddresses`, 'blue')
  const mainCity = req.params.city as AvailableMainCities
  const city = queryParamValidator(req.query.city as string) as AvailableCities
  const addressQuery = queryParamValidator(req.query.q as string)
  if (!city || !addressQuery) {
    res.status(403).send('missing params' as never)
    return
  }
  if (addressQuery.trim().length < 4) {
    res.json([])
    return
  }
  let data: DataGouvAddressItem[] = []
  try {
    data = await AddressService.getAddresses(city, addressQuery)
  } catch (e) {
    // Fail closed : une panne/dérive du geocodeur n'est jamais un 200 []
    // silencieux (indistinguable d'un « no match »).
    const err = e as { error?: string; msg?: string }
    const status = err?.error === ERROR_CODE.ApiAdresseError ? 502 : 500
    res.status(status).json({
      error: err?.error ?? ERROR_CODE.Other,
      msg: err?.msg ?? 'address lookup failed',
    })
    return
  }
  if (isFake(mainCity)) {
    res.json(data)
    return
  }
  const districtFilterFactory = new DistrictFilterFactory(mainCity)
  data = (await Promise.all(
    data.map(async (elem: DataGouvAddressItem) => {
      const currentDistrictFilter = districtFilterFactory.currentDistrictFilter(
        {
          coordinates: {
            lng: elem.geometry.coordinates[0],
            lat: elem.geometry.coordinates[1],
          },
        },
      )
      const district: ZoneDocument =
        await currentDistrictFilter.getFirstDistrict()
      return {
        ...elem,
        districtName: district
          ? currentDistrictFilter.digZoneInProperties(district.properties)
          : null,
      }
    }),
  )) as FinalDataGouvAddressItem[]
  res.json(data)
}

// --- Routes publiques (anciennement montées par Express dans src/index.ts) ---

export const LegacyRoutes = Layer.mergeAll(
  legacyGet('/version', '/version', getIsExtensionUpToDate),
  legacyGet('/cities/list', '/cities', getValidCityList),
  legacyGet('/shop', '/shop', getRelevantAds),
  legacyGet('/simulator/:city', '/simulator', simulator, {}),
  legacyGet('/simulator/mon-loyer/:city', '/simulator', simulator, {}),
  legacyGet('/districts/geojson/:city', '/districts', getGeodata, {
    fakeAccepted: true,
  }),
  legacyGet('/districts/list/:city', '/districts', getDistricts, {}),
  legacyGet('/districts/address/:city', '/districts', getAddresses, {}),
  legacyGet('/stats/need-captcha', '/stats', getNeedCaptcha),
  legacyGet('/stats/welcome/:city', '/stats', getWelcomeText, {
    allAccepted: true,
  }),
  legacyGet('/stats/map/france', '/stats', getMapFrance),
  legacyGet('/stats/map/:city', '/stats', getMap, {}),
  legacyGet('/stats/chloropleth-map/:city', '/stats', getChloroplethMap, {}),
  legacyGet(
    '/stats/chloropleth-cities-map/:city',
    '/stats',
    getChloroplethCitiesMap,
    {},
  ),
  legacyGet('/stats/price-difference/:city', '/stats', getPriceDifference, {}),
  legacyGet('/stats/is-legal-per-surface/:city', '/stats', getLegalPerSurface, {
    allAccepted: true,
  }),
  legacyGet('/stats/price-variation/:city', '/stats', getPriceVariation, {
    allAccepted: true,
  }),
  legacyGet('/stats/is-legal-variation/:city', '/stats', getIsLegalVariation, {
    allAccepted: true,
  }),
  legacyGet('/stats/is-legal-per-renter/:city', '/stats', getLegalPerRenter, {
    allAccepted: true,
  }),
  legacyGet(
    '/stats/is-legal-per-classic-renter/:city',
    '/stats',
    getLegalPerClassicRenter,
    { allAccepted: true },
  ),
  legacyGet('/stats/is-legal-per-website/:city', '/stats', getLegalPerWebsite, {
    allAccepted: true,
  }),
  legacyGet('/stats/is-legal-per-dpe/:city', '/stats', getLegalPerDPE, {
    allAccepted: true,
  }),
)
