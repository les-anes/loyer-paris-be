import { Schema } from 'effect'
import { ObjectId, type IndexDescription } from 'mongodb'

export const EmpriseBatieDocument = Schema.Struct({
  _id: Schema.instanceOf(ObjectId),
  OBJECTID: Schema.Number,
  geometry: Schema.Unknown,
  properties: Schema.Record(Schema.String, Schema.Unknown),
})
export type EmpriseBatieDocument = Schema.Schema.Type<
  typeof EmpriseBatieDocument
>

export const empriseBatieIndexes: IndexDescription[] = [
  { key: { OBJECTID: 1 }, unique: true },
  { key: { geometry: '2dsphere' } },
]
