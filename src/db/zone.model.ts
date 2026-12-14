import { Schema } from 'effect'
import { ObjectId, type IndexDescription } from 'mongodb'
import { EstEnsembleDistrictItemProperties } from '@interfaces/est-ensemble'
import { ParisDistrictItemProperties } from '@interfaces/paris'
import { PlaineCommuneDistrictItemProperties } from '@interfaces/plaine-commune'
import {
  DISPLAY_ZONE_FIELD,
  DISPLAY_CITY_FIELD,
  DISPLAY_MAIN_CITY_FIELD,
} from '@services/districts/districts-list'

export interface ZoneProperties {
  city: string
  codeObservatoire: string
  codeInsee: string
  zone: string
  postalCode: string
  year: string
}

export interface Zone {
  type: string
  geometry:
    | {
        type: 'MultiPolygon'
        coordinates: number[][][]
      }
    | { type: 'GeometryCollection'; geometries: ZoneDocument }
  properties:
    | ZoneProperties
    | PlaineCommuneDistrictItemProperties
    | EstEnsembleDistrictItemProperties
    | ParisDistrictItemProperties
}

/** Document GeoJSON d'une collection de zones (ex-HydratedDocument). */
export interface ZoneDocument extends Zone {
  _id?: ObjectId
}

export interface ZoneDocumentSerialized extends ZoneDocument {
  properties: (
    | ZoneProperties
    | PlaineCommuneDistrictItemProperties
    | EstEnsembleDistrictItemProperties
    | ParisDistrictItemProperties
  ) & {
    [DISPLAY_ZONE_FIELD]: string
    [DISPLAY_CITY_FIELD]: string
    [DISPLAY_MAIN_CITY_FIELD]: string
    isFake: boolean
  }
}

/** Décodage Effect Schema d'une ligne de collection de zones. */
export const ZoneRow = Schema.Struct({
  _id: Schema.instanceOf(ObjectId),
  type: Schema.String,
  geometry: Schema.Unknown,
  properties: Schema.Record(Schema.String, Schema.Unknown),
})
export type ZoneRow = Schema.Schema.Type<typeof ZoneRow>

export const zoneIndexes: IndexDescription[] = [
  { key: { geometry: '2dsphere' } },
]
