import { Schema } from 'effect'

const IncompleteAd = Schema.Struct({
  id: Schema.String,
  website: Schema.String,
  url: Schema.String,
  city: Schema.optional(Schema.Union(Schema.String, Schema.Null)),
})

/** Annonce inexploitable (4xx) : pas un bug. */
export class AdRejected extends Schema.TaggedError<AdRejected>()('AdRejected', {
  code: Schema.String,
  msg: Schema.String,
  status: Schema.Number,
  /** Rejet à persister dans IncompleteRent (relance/analyse). */
  incomplete: Schema.Boolean,
  /** Joint par le pipeline (héritage de digData) : repris tel quel dans le corps JSON. */
  incompleteAd: Schema.optional(IncompleteAd),
}) {}

/** Geocodeur indisponible après retries. `status` = statut HTTP amont si connu. */
export class GeocoderUnavailable extends Schema.TaggedError<GeocoderUnavailable>()(
  'GeocoderUnavailable',
  { msg: Schema.String, status: Schema.optional(Schema.Number) },
) {}

/** Bug ou panne d'infra (5xx). */
export class Unexpected extends Schema.TaggedError<Unexpected>()('Unexpected', {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {}

const CLIENT_ERROR = new Set([
  'minimal',
  'address',
  'badLocation',
  'colocation',
  'price',
  'surface',
  'other',
])

/** Pont depuis le code historique : `throw {error, msg, ...}` → erreur typée. */
export const fromThrown = (
  operation: string,
  e: unknown,
): AdRejected | Unexpected => {
  const t = e as {
    error?: string
    msg?: string
    status?: number
    isIncompleteAd?: boolean
  }
  if (t?.error && (CLIENT_ERROR.has(t.error) || t.error === 'filter')) {
    return new AdRejected({
      code: t.error,
      msg: t.msg ?? '',
      status: t.status ?? (t.error === 'filter' ? 422 : 400),
      incomplete: t.isIncompleteAd === true,
    })
  }
  return new Unexpected({ operation, cause: e })
}
