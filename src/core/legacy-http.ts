import { Effect } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { getMainCityList, isFake } from '@services/city-config/city-selectors'
import { AvailableMainCities } from '@services/city-config/main-cities'

/**
 * Pont minimal pour les handlers historiques `(req, res) => …` : ils n'utilisent
 * que `req.params`, `req.query`, `req.baseUrl` et `res.status().json()/set()`.
 * Aucun type Express n'est requis ; `legacyGet` traduit vers `HttpServerResponse`.
 */
export interface LegacyRequest {
  params: Record<string, string>
  query: Record<string, unknown>
  baseUrl: string
}
export interface LegacyResponse {
  status(code: number): LegacyResponse
  json(body: unknown): void
  send(body: unknown): void
  set(headers: Record<string, string>): void
}
export type LegacyHandler = (
  req: LegacyRequest,
  res: LegacyResponse,
) => unknown | Promise<unknown>

/** Reprise de l'ancien `paramMiddleware` (src/services/api/validations.ts). */
const isMainCityValid = (
  mainCity: AvailableMainCities | 'all',
  allAccepted: boolean,
  fakeAccepted: boolean,
): boolean => {
  if (allAccepted && mainCity === 'all') return true
  if (
    !getMainCityList().includes(mainCity as AvailableMainCities) ||
    (!fakeAccepted && isFake(mainCity as AvailableMainCities))
  ) {
    return false
  }
  return true
}

export interface CityCheck {
  allAccepted?: boolean
  fakeAccepted?: boolean
}

/**
 * Enregistre un handler legacy en route GET du HttpRouter Effect.
 * `cityCheck` reproduit `paramMiddleware` : 403 `{message:'City params not valid'}`
 * si `req.params.city` est invalide.
 */
export const legacyGet = (
  path: `/${string}`,
  baseUrl: string,
  handler: LegacyHandler,
  cityCheck: CityCheck | null = null,
) =>
  HttpRouter.add(
    'GET',
    path,
    Effect.gen(function* () {
      const httpReq = yield* HttpServerRequest.HttpServerRequest
      const params = yield* HttpRouter.params
      const url = new URL(httpReq.url, 'http://localhost')
      const query: Record<string, unknown> = {}
      for (const [k, v] of url.searchParams.entries()) query[k] = v
      const req: LegacyRequest = {
        params: params as Record<string, string>,
        query,
        baseUrl,
      }

      if (cityCheck) {
        const city = req.params.city as AvailableMainCities | 'all'
        if (
          !isMainCityValid(
            city,
            cityCheck.allAccepted === true,
            cityCheck.fakeAccepted === true,
          )
        ) {
          return HttpServerResponse.jsonUnsafe(
            { message: 'City params not valid' },
            { status: 403 },
          )
        }
      }

      const captured = {
        status: 200,
        body: undefined as unknown,
        headers: {} as Record<string, string>,
        isJson: false,
      }
      const res: LegacyResponse = {
        status(code) {
          captured.status = code
          return res
        },
        json(body) {
          captured.body = body
          captured.isJson = true
          captured.headers['content-type'] = 'application/json'
        },
        send(body) {
          captured.body = body
          captured.isJson = false
        },
        set(headers) {
          Object.assign(captured.headers, headers)
        },
      }

      yield* Effect.promise(async () => handler(req, res))

      if (captured.isJson) {
        return HttpServerResponse.jsonUnsafe(captured.body, {
          status: captured.status,
          headers: captured.headers,
        })
      }
      return HttpServerResponse.text(String(captured.body ?? ''), {
        status: captured.status,
        headers: captured.headers,
      })
    }),
  )
