import { Context, Effect, Layer, Option, Schedule, Schema } from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'
import { DataGouvAddressItem } from '@interfaces/address'
import { inseeCode } from '@services/city-config/city-selectors'
import { AvailableCities } from '@services/city-config/classic-cities'
import { AppConfig } from './config'
import { GeocoderUnavailable } from './errors'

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
 * sans résultat (status OK, results []) → [] légitime ; réponse illisible ou
 * dérivée, ou statut amont ≠ OK → GeocoderUnavailable (jamais un [] silencieux) ;
 * 504 → échec immédiat ; autre échec HTTP → 5 tentatives (1s,2s,4s,8s) puis
 * GeocoderUnavailable.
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

      const statusOf = (e: { reason: { _tag: string } }) =>
        e.reason._tag === 'StatusCodeError'
          ? (e.reason as unknown as { response: { status: number } }).response
              .status
          : undefined

      return Geocoder.of({
        complete: Effect.fn('Geocoder.complete')(function* (city, query) {
          if (query.trim().length < 4) return []
          const body = yield* http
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
              Effect.retry({
                schedule: Schedule.exponential('1 second'),
                times: 4,
                while: (e) => statusOf(e) !== 504,
              }),
              Effect.mapError(
                (e) =>
                  new GeocoderUnavailable({
                    msg: e.message,
                    status: statusOf(e),
                  }),
              ),
            )
          const decoded = Schema.decodeUnknownOption(Completion)(body)
          if (Option.isNone(decoded)) {
            yield* Effect.logWarning(
              `Geocoder.complete: unreadable response for "${query}" (schema drift)`,
            )
            return yield* new GeocoderUnavailable({
              msg: 'geocoder response unreadable (schema drift)',
            })
          }
          const { status, results } = decoded.value
          if (status !== 'OK') {
            yield* Effect.logWarning(
              `Geocoder.complete: upstream status "${status}" for "${query}"`,
            )
            return yield* new GeocoderUnavailable({
              msg: `geocoder upstream status ${status}`,
            })
          }
          return toItems(results, inseeCode(city))
        }),
      })
    }),
  )
}
