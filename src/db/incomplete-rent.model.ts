import { Schema } from 'effect'
import { ObjectId, type IndexDescription } from 'mongodb'

export const IncompleteRentDocument = Schema.Struct({
  _id: Schema.instanceOf(ObjectId),
  id: Schema.String,
  website: Schema.String,
  url: Schema.String,
  errorType: Schema.String,
  errorMessage: Schema.String,
  city: Schema.optional(Schema.String),
  createdAt: Schema.Date,
})
export type IncompleteRentDocument = Schema.Schema.Type<
  typeof IncompleteRentDocument
>

export const incompleteRentIndexes: IndexDescription[] = [
  { key: { id: 1, website: 1 }, unique: true },
]
