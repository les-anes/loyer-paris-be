import { Schema, SchemaGetter } from 'effect'
import { ObjectId, type IndexDescription } from 'mongodb'

/**
 * Coordonnée : stockée en string (comme le cast mongoose), l'app peut
 * fournir un number — encodé en string à l'écriture.
 */
const Coordinate = Schema.Union([Schema.String, Schema.Number]).pipe(
  Schema.encodeTo(Schema.String, {
    decode: SchemaGetter.transform((s: string) => s as string | number),
    encode: SchemaGetter.transform((v: string | number) => String(v)),
  }),
)

/**
 * Document de la collection `rents`, décodé via Effect Schema.
 * Les champs `required` du schéma mongoose restent requis ici.
 */
export const RentDocument = Schema.Struct({
  _id: Schema.instanceOf(ObjectId),
  id: Schema.String,
  website: Schema.String,
  isLegal: Schema.Boolean,
  maxPrice: Schema.Number,
  district: Schema.String,
  price: Schema.Number,
  priceExcludingCharges: Schema.Number,
  surface: Schema.Number,
  city: Schema.String,
  mainCity: Schema.String,
  url: Schema.optional(Schema.String),
  address: Schema.optional(Schema.String),
  postalCode: Schema.optional(Schema.String),
  longitude: Schema.optional(Coordinate),
  latitude: Schema.optional(Coordinate),
  hasFurniture: Schema.optional(Schema.Boolean),
  isHouse: Schema.optional(Schema.Boolean),
  roomCount: Schema.optional(Schema.Number),
  yearBuilt: Schema.optional(
    Schema.Array(Schema.Union([Schema.Number, Schema.Null])),
  ),
  renter: Schema.optional(Schema.String),
  createdAt: Schema.Date,
  stations: Schema.optional(Schema.Array(Schema.String)),
  dpe: Schema.optional(Schema.String),
  isFake: Schema.optional(Schema.Boolean),
  lastSeen: Schema.Date,
  rentComplement: Schema.optional(Schema.Number),
})
export type RentDocument = Schema.Schema.Type<typeof RentDocument>

/** Index unique historique : id + website + priceExcludingCharges. */
export const rentIndexes: IndexDescription[] = [
  { key: { id: 1, website: 1, priceExcludingCharges: 1 }, unique: true },
]
