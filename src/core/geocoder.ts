import { Context, Effect, Layer, Option, Schedule, Schema } from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'
import { DataGouvAddressItem } from '@interfaces/address'
import { inseeCode } from '@services/city-config/city-selectors'
import { AvailableCities } from '@services/city-config/classic-cities'
import { AppConfig } from './config'
import { GeocoderUnavailable } from './errors'

/**
 * Enveloppe minimale : distingue « l'amont a parlé » (status lisible) de la
 * dérive de forme. Un status ≠ OK est un échec transitoire amont (ex.
 * « The request is taking too long to complete » sous rafale, l'API
 * advertise x-ratelimit-limit-second: 1) → retenté comme un 5xx.
 */
const Envelope = Schema.Struct({ status: Schema.String })

/**
 * Forme de production relevée sur data.geopf.fr (WGS84 degrés) : `status`,
 * `results` et tous les champs d'item sont requis. Toute dérive de forme
 * (champ absent, type inattendu) fait échouer le décodage → fail closed.
 */
const Completion = Schema.Struct({
  status: Schema.String,
  results: Schema.Array(
    Schema.Struct({
      fulltext: Schema.String,
      x: Schema.Number,
      y: Schema.Number,
      street: Schema.String,
      zipcode: Schema.String,
      city: Schema.String,
    }),
  ),
})

/** Échec transitoire amont (HTTP 200, status ≠ OK) : retenté. */
class UpstreamTransient extends Schema.TaggedError<UpstreamTransient>()(
  'UpstreamTransient',
  { msg: Schema.String },
) {}

/** Dérive de forme (réponse illisible) : déterministe, jamais retentée. */
class ResponseDrift extends Schema.TaggedError<ResponseDrift>()(
  'ResponseDrift',
  { msg: Schema.String },
) {}

/**
 * Décode le corps : status amont ≠ OK → transitoire (retry) ; forme
 * illisible → dérive (pas de retry) ; sinon la completion validée.
 */
const decodeCompletion = (
  body: unknown,
): Effect.Effect<typeof Completion.Type, UpstreamTransient | ResponseDrift> =>
  Effect.gen(function* () {
    const envelope = Schema.decodeUnknownOption(Envelope)(body)
    if (Option.isSome(envelope) && envelope.value.status !== 'OK') {
      return yield* new UpstreamTransient({
        msg: `geocoder upstream status ${envelope.value.status}`,
      })
    }
    const decoded = Schema.decodeUnknownOption(Completion)(body)
    if (Option.isNone(decoded)) {
      return yield* new ResponseDrift({
        msg: 'geocoder response unreadable (schema drift)',
      })
    }
    return decoded.value
  })

const toItems = (
  results: typeof Completion.Type.results,
  citycode: string,
): DataGouvAddressItem[] =>
  results.map((r) => {
    const housenumber = r.fulltext.match(/^\d+/)?.[0] ?? ''
    return {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [r.x, r.y] },
      properties: {
        label: r.fulltext,
        score: 1,
        housenumber,
        id: `${citycode}_${r.street.replace(/\s+/g, '_')}_${housenumber || '00000'}`,
        name: `${housenumber ? housenumber + ' ' : ''}${r.street}`,
        postcode: r.zipcode,
        citycode,
        x: r.x,
        y: r.y,
        city: r.city,
        importance: 1,
        street: r.street,
      },
    } as DataGouvAddressItem
  })

/**
 * Seam : (texte, ville) → adresses candidates.
 * Contrat (fail closed) : requête < 4 car. → [] sans appel ; réponse valide
 * sans résultat (status OK, results []) → [] légitime ; dérive de forme
 * (réponse illisible) → GeocoderUnavailable immédiat, sans retry
 * (déterministe) ; échec transitoire (5xx sauf 504, ou HTTP 200 avec
 * status amont ≠ OK) → 5 tentatives (1s,2s,4s,8s) puis GeocoderUnavailable ;
 * 504 → échec immédiat. Jamais un [] silencieux.
 */
export class Geocoder extends Context.Service<
  Geocoder,
  {
    readonly complete: (
      city: AvailableCities,
      query: string,
    ) => Effect.Effect<DataGouvAddressItem[], GeocoderUnavailable>
  }
>()('Geocoder') {
  static layer = Layer.effect(
    Geocoder,
    Effect.gen(function* () {
      const { geocoderUrl } = yield* AppConfig
      const http = (yield* HttpClient.HttpClient).pipe(
        HttpClient.filterStatusOk,
      )

      const statusOf = (e: unknown) => {
        const reason = (
          e as {
            reason?: { _tag?: string; response?: { status?: number } }
          }
        )?.reason
        return reason?._tag === 'StatusCodeError'
          ? reason.response?.status
          : undefined
      }
      const isDrift = (e: unknown) =>
        (e as { _tag?: string })?._tag === 'ResponseDrift'
      const messageOf = (e: unknown): string => {
        const t = e as { msg?: string; message?: string }
        return t?.msg ?? t?.message ?? String(e)
      }

      return Geocoder.of({
        complete: Effect.fn('Geocoder.complete')(function* (city, query) {
          if (query.trim().length < 4) return []
          const { results } = yield* http
            .execute(
              HttpClientRequest.get(geocoderUrl).pipe(
                HttpClientRequest.setUrlParams({
                  text: `${query} ${city}`,
                  type: 'StreetAddress',
                  maximumResponses: '5',
                }),
              ),
            )
            .pipe(
              Effect.flatMap((r) => r.json),
              Effect.flatMap(decodeCompletion),
              Effect.retry({
                schedule: Schedule.exponential('1 second'),
                times: 4,
                while: (e) => statusOf(e) !== 504 && !isDrift(e),
              }),
              Effect.tapError((e) =>
                Effect.logWarning(
                  `Geocoder.complete: "${query}" → ${messageOf(e)}`,
                ),
              ),
              Effect.mapError(
                (e) =>
                  new GeocoderUnavailable({
                    msg: messageOf(e),
                    status: statusOf(e),
                  }),
              ),
            )
          return toItems(results, inseeCode(city))
        }),
      })
    }),
  )
}
