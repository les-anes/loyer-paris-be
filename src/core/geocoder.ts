import { Context, Effect, Layer, Option, Schedule, Schema } from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'
import { DataGouvAddressItem } from '@interfaces/address'
import { inseeCode } from '@services/city-config/city-selectors'
import { AvailableCities } from '@services/city-config/classic-cities'
import { AppConfig } from './config'
import { GeocoderUnavailable } from './errors'

const Completion = Schema.Struct({
  results: Schema.optional(
    Schema.Array(
      Schema.Struct({
        fulltext: Schema.String,
        x: Schema.Number,
        y: Schema.Number,
        street: Schema.optional(Schema.String),
        zipcode: Schema.optional(Schema.String),
        city: Schema.optional(Schema.String),
      }),
    ),
  ),
})

const toItems = (
  results: NonNullable<typeof Completion.Type.results>,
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
        id: `${citycode}_${r.street?.replace(/\s+/g, '_')}_${housenumber || '00000'}`,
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
 * Contrat : requête < 4 car. → [] sans appel ; réponse illisible → [] ;
 * 504 → échec immédiat ; autre échec → 5 tentatives (1s,2s,4s,8s) puis GeocoderUnavailable.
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
          return Option.isSome(decoded) && decoded.value.results
            ? toItems(decoded.value.results, inseeCode(city))
            : []
        }),
      })
    }),
  )
}
