import { Layer } from 'effect'
import { HttpRouter } from 'effect/http'
import { ERROR_CODE } from '@services/api/errors'
import { closeDbConnections } from '@test-utils/website-test-harness'
import { LegacyRoutes } from '../legacy-routes'

// Services lourds mockés : on teste le routage/statut/corps, pas la logique métier.
vi.mock('@services/shop/relevant-ads', () => ({
  getRelevantAds: vi.fn((_req: unknown, res: { json: (b: unknown) => void }) =>
    res.json({ ads: [1, 2] }),
  ),
}))
vi.mock('@services/simulator/simulator', () => ({
  simulator: vi.fn((_req: unknown, res: { json: (b: unknown) => void }) =>
    res.json({ simulated: true }),
  ),
}))
vi.mock('@services/stats/welcome-text', () => ({
  getWelcomeText: vi.fn((_req: unknown, res: { json: (b: unknown) => void }) =>
    res.json({ welcome: true }),
  ),
}))
vi.mock('@services/stats/map', () => ({
  getMap: vi.fn((_req: unknown, res: { json: (b: unknown) => void }) =>
    res.json({ map: 'city' }),
  ),
}))
vi.mock('@services/stats/map-france', () => ({
  getMapFrance: vi.fn((_req: unknown, res: { json: (b: unknown) => void }) =>
    res.json({ map: 'france' }),
  ),
}))
vi.mock('@services/stats/chloropleth-map', () => ({
  getChloroplethMap: vi.fn(
    (_req: unknown, res: { json: (b: unknown) => void }) =>
      res.json({ choro: 'city' }),
  ),
}))
vi.mock('@services/stats/chloropleth-cities-map', () => ({
  getChloroplethCitiesMap: vi.fn(
    (_req: unknown, res: { json: (b: unknown) => void }) =>
      res.json({ choro: 'cities' }),
  ),
}))
vi.mock('@services/stats/price-difference', () => ({
  getPriceDifference: vi.fn(
    (_req: unknown, res: { json: (b: unknown) => void }) =>
      res.json({ diff: true }),
  ),
}))
vi.mock('@services/stats/price-variation', () => ({
  getPriceVariation: vi.fn(
    (_req: unknown, res: { json: (b: unknown) => void }) =>
      res.json({ variation: true }),
  ),
}))
vi.mock('@services/stats/is-legal-variation', () => ({
  getIsLegalVariation: vi.fn(
    (_req: unknown, res: { json: (b: unknown) => void }) =>
      res.json({ variation: 'legal' }),
  ),
}))
vi.mock('@services/stats/legal-per-surface', () => ({
  getLegalPerSurface: vi.fn(
    (_req: unknown, res: { json: (b: unknown) => void }) =>
      res.json({ per: 'surface' }),
  ),
}))
vi.mock('@services/stats/legal-per-renter', () => ({
  getLegalPerRenter: vi.fn(
    (_req: unknown, res: { json: (b: unknown) => void }) =>
      res.json({ per: 'renter' }),
  ),
}))
vi.mock('@services/stats/legal-per-classic-renter', () => ({
  getLegalPerClassicRenter: vi.fn(
    (_req: unknown, res: { json: (b: unknown) => void }) =>
      res.json({ per: 'classic' }),
  ),
}))
vi.mock('@services/stats/legal-per-website', () => ({
  getLegalPerWebsite: vi.fn(
    (_req: unknown, res: { json: (b: unknown) => void }) =>
      res.json({ per: 'website' }),
  ),
}))
vi.mock('@services/stats/legal-per-dpe', () => ({
  getLegalPerDPE: vi.fn((_req: unknown, res: { json: (b: unknown) => void }) =>
    res.json({ per: 'dpe' }),
  ),
}))
vi.mock('@services/districts/districts-list', () => ({
  DistrictsList: class {
    currentGeodata = vi.fn().mockResolvedValue({ geo: true })
    districtElemWithGroupBy = vi.fn().mockResolvedValue([{ d: 1 }])
  },
}))
vi.mock('@services/diggers/address-service', () => ({
  AddressService: {
    getAddresses: vi.fn().mockResolvedValue([
      {
        geometry: { coordinates: [2.35, 48.85] },
        properties: {},
      },
    ]),
  },
}))

afterAll(closeDbConnections)

const get = async (path: string) => {
  const app = HttpRouter.toWebHandler(
    Layer.mergeAll(LegacyRoutes, HttpRouter.cors()),
  )
  await app.ready()
  const res = await app.handler(
    new Request(`http://x${path}`, { method: 'GET' }),
  )
  const text = await res.text()
  let body: unknown = text
  try {
    body = JSON.parse(text)
  } catch {
    /* texte */
  }
  await app.dispose()
  return { status: res.status, body }
}

describe('Routes publiques legacy portées dans src/core (mêmes routes/statuts/corps)', () => {
  it('GET /version?version=6.0.0 -> 200 true (extension à mettre à jour)', async () => {
    expect(await get('/version?version=6.0.0')).toEqual({
      status: 200,
      body: true,
    })
  })
  it('GET /version?version=6.1.1 -> 200 false (à jour)', async () => {
    expect(await get('/version?version=6.1.1')).toEqual({
      status: 200,
      body: false,
    })
  })
  it('GET /cities/list -> 200 dictionnaire de villes', async () => {
    const { status, body } = await get('/cities/list')
    expect(status).toBe(200)
    expect(body).toHaveProperty('paris')
  })
  it('GET /shop -> 200 {ads}', async () => {
    expect(await get('/shop')).toEqual({ status: 200, body: { ads: [1, 2] } })
  })
  it('GET /simulator/paris -> 200 simulé', async () => {
    expect(await get('/simulator/paris')).toEqual({
      status: 200,
      body: { simulated: true },
    })
  })
  it('GET /simulator/mon-loyer/paris -> 200 simulé', async () => {
    expect(await get('/simulator/mon-loyer/paris')).toEqual({
      status: 200,
      body: { simulated: true },
    })
  })
  it('GET /simulator/ville-inconnue -> 403 City params not valid', async () => {
    const { status, body } = await get('/simulator/ville-inconnue')
    expect(status).toBe(403)
    expect(body).toEqual({ message: 'City params not valid' })
  })
  it('GET /districts/geojson/paris -> 200 geojson (fakeAccepted)', async () => {
    expect(await get('/districts/geojson/paris')).toEqual({
      status: 200,
      body: { geo: true },
    })
  })
  it('GET /districts/list/paris?city=paris -> 200 liste', async () => {
    expect(await get('/districts/list/paris?city=paris')).toEqual({
      status: 200,
      body: [{ d: 1 }],
    })
  })
  it('GET /districts/list/paris sans city -> 403 missing params', async () => {
    const { status, body } = await get('/districts/list/paris')
    expect(status).toBe(403)
    expect(body).toBe('missing params')
  })
  it('GET /districts/address/paris?city=paris&q=rue -> 200 adresses', async () => {
    const { status } = await get(
      '/districts/address/paris?city=paris&q=rue%20de',
    )
    expect(status).toBe(200)
  })
  it('GET /districts/address/paris — geocodeur en panne -> 502 (jamais 200 [])', async () => {
    const { AddressService } = await import('@services/diggers/address-service')
    vi.mocked(AddressService.getAddresses).mockRejectedValueOnce(
      Object.assign(new Error('upstream 504'), {
        error: ERROR_CODE.ApiAdresseError,
        msg: 'upstream 504',
        status: 504,
      }),
    )
    const res = await get('/districts/address/paris?city=paris&q=rue%20de')
    expect(res.status).toBe(502)
    expect(res.body).toMatchObject({ error: ERROR_CODE.ApiAdresseError })
  })
  it('GET /districts/address/paris — erreur inattendue -> 500', async () => {
    const { AddressService } = await import('@services/diggers/address-service')
    vi.mocked(AddressService.getAddresses).mockRejectedValueOnce(
      new TypeError('boom'),
    )
    const res = await get('/districts/address/paris?city=paris&q=rue%20de')
    expect(res.status).toBe(500)
  })
  it('GET /districts/address/paris sans q -> 403 missing params', async () => {
    const res = await get('/districts/address/paris?city=paris')
    expect(res.status).toBe(403)
    expect(res.body).toBe('missing params')
  })
  it('GET /stats/need-captcha -> 200 false', async () => {
    expect(await get('/stats/need-captcha')).toEqual({
      status: 200,
      body: false,
    })
  })
  it('GET /stats/welcome/all (allAccepted) -> 200', async () => {
    expect(await get('/stats/welcome/all')).toEqual({
      status: 200,
      body: { welcome: true },
    })
  })
  it('GET /stats/welcome/ville-inconnue -> 403', async () => {
    const { status, body } = await get('/stats/welcome/ville-inconnue')
    expect(status).toBe(403)
    expect(body).toEqual({ message: 'City params not valid' })
  })
  it('GET /stats/map/france -> getMapFrance (statique prioritaire sur :city)', async () => {
    const { getMapFrance } = await import('@services/stats/map-france')
    const { getMap } = await import('@services/stats/map')
    const res = await get('/stats/map/france')
    expect(res).toEqual({ status: 200, body: { map: 'france' } })
    expect(getMapFrance).toHaveBeenCalled()
    expect(getMap).not.toHaveBeenCalled()
  })
  it('GET /stats/map/paris -> getMap', async () => {
    expect(await get('/stats/map/paris')).toEqual({
      status: 200,
      body: { map: 'city' },
    })
  })
  it('GET /stats/chloropleth-map/paris -> 200', async () => {
    expect(await get('/stats/chloropleth-map/paris')).toEqual({
      status: 200,
      body: { choro: 'city' },
    })
  })
  it('GET /stats/chloropleth-cities-map/paris -> 200', async () => {
    expect(await get('/stats/chloropleth-cities-map/paris')).toEqual({
      status: 200,
      body: { choro: 'cities' },
    })
  })
  it('GET /stats/price-difference/paris -> 200', async () => {
    expect(await get('/stats/price-difference/paris')).toEqual({
      status: 200,
      body: { diff: true },
    })
  })
  it('GET /stats/price-variation/all -> 200', async () => {
    expect(await get('/stats/price-variation/all')).toEqual({
      status: 200,
      body: { variation: true },
    })
  })
  it('GET /stats/is-legal-variation/all -> 200', async () => {
    expect(await get('/stats/is-legal-variation/all')).toEqual({
      status: 200,
      body: { variation: 'legal' },
    })
  })
  it('GET /stats/is-legal-per-surface/all -> 200', async () => {
    expect(await get('/stats/is-legal-per-surface/all')).toEqual({
      status: 200,
      body: { per: 'surface' },
    })
  })
  it('GET /stats/is-legal-per-renter/all -> 200', async () => {
    expect(await get('/stats/is-legal-per-renter/all')).toEqual({
      status: 200,
      body: { per: 'renter' },
    })
  })
  it('GET /stats/is-legal-per-classic-renter/all -> 200', async () => {
    expect(await get('/stats/is-legal-per-classic-renter/all')).toEqual({
      status: 200,
      body: { per: 'classic' },
    })
  })
  it('GET /stats/is-legal-per-website/all -> 200', async () => {
    expect(await get('/stats/is-legal-per-website/all')).toEqual({
      status: 200,
      body: { per: 'website' },
    })
  })
  it('GET /stats/is-legal-per-dpe/all -> 200', async () => {
    expect(await get('/stats/is-legal-per-dpe/all')).toEqual({
      status: 200,
      body: { per: 'dpe' },
    })
  })
})
