import type { Mock } from 'vitest'
import { Effect, Layer } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
import { Ad, CleanAd, FilteredResult } from '@interfaces/ad'
import { DigService } from '@services/diggers/dig'
import { extractAd } from '@services/extraction/extract-ad'
import { FilterFactory } from '@services/filters/encadrement-filter/filter-factory'
import { setLatestInstagramStoryImage } from '@services/instagram-story-image'
import { closeDbConnections } from '@test-utils/website-test-harness'
import { Notifier, Rents } from '../services'
import {
  dataDeprecated,
  dataV2,
  InstagramStoryRoute,
  SitesRoute,
} from '../routes'

vi.mock('@services/extraction/extract-ad')

const mockExtractAd = extractAd as Mock

afterAll(closeDbConnections)
afterEach(() => vi.restoreAllMocks())
beforeEach(() => {
  mockExtractAd.mockReset()
})

const AD: Ad = {
  id: '',
  cityLabel: 'paris 11e (75011)',
  description: 'Bel appartement lumineux.',
  price: 1200,
  surface: 45,
}

const CLEAN_AD: CleanAd = {
  id: '42',
  roomCount: 2,
  hasFurniture: false,
  surface: 45,
  price: 1200,
  address: '16 boulevard voltaire',
  postalCode: '75011',
  city: 'paris',
  coordinates: { lat: 48.8566, lng: 2.3522 },
  blurryCoordinates: { lat: 48.8566, lng: 2.3522 },
  yearBuilt: [1970],
  renter: 'Particulier',
  stations: [],
  charges: 50,
  hasCharges: true,
  isHouse: false,
  dpe: 'C',
  rentComplement: null,
}

const FILTERED: FilteredResult = {
  maxPrice: 30,
  refPrice: 30,
  minPrice: 20,
  districtName: 'Paris 11e',
  isFurnished: false,
  roomCount: '2',
  yearBuilt: '1946-1990',
}

const body = (over: Record<string, unknown> = {}) => ({
  id: '42',
  platform: 'chrome',
  url: 'https://www.pap.fr/annonce/42?tracking=1',
  data: JSON.stringify('<html><body>Annonce pap</body></html>'),
  ...over,
})

/** Seams factices : on observe ce qui sort, pas comment. */
const fakes = () => {
  const save = vi.fn(() => Effect.void)
  const saveIncomplete = vi.fn(() => Effect.void)
  const send = vi.fn(() => Effect.void)
  const layer = Layer.mergeAll(
    Layer.succeed(Rents, Rents.of({ save, saveIncomplete })),
    Layer.succeed(Notifier, Notifier.of({ send })),
  )
  return { layer, save, saveIncomplete, send }
}

const run = <A, E, R>(t: ReturnType<typeof fakes>, e: Effect.Effect<A, E, R>) =>
  Effect.runPromise(e.pipe(Effect.provide(t.layer)) as Effect.Effect<A, E>)

const json = (r: HttpServerResponse.HttpServerResponse) =>
  JSON.parse((r.body as { text?: string }).text ?? 'null')

describe('POST /:site/data/v2 — statuts et corps identiques à l’ancien Express', () => {
  it('succès : 200 + annonce sérialisée, loyer persisté avec URL nettoyée', async () => {
    mockExtractAd.mockResolvedValue(AD)
    vi.spyOn(DigService.prototype, 'digInAd').mockResolvedValue(CLEAN_AD)
    vi.spyOn(
      FilterFactory.prototype,
      'currentEncadrementFilter',
    ).mockReturnValue({
      find: () => Promise.resolve(FILTERED),
    } as never)
    const t = fakes()
    const res = await run(t, dataV2('pap', body()))
    expect(res.status).toBe(200)
    expect(json(res)).toMatchObject({
      detectedInfo: { price: { value: 1200 }, surface: { value: 45 } },
    })
    expect(t.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: '42',
        website: 'pap',
        url: 'https://www.pap.fr/annonce/42',
        isLegal: true,
      }),
    )
    expect(t.saveIncomplete).not.toHaveBeenCalled()
  })

  it('colocation : 400 {error, msg, isIncompleteAd, incompleteAd}', async () => {
    mockExtractAd.mockResolvedValue(AD)
    vi.spyOn(DigService.prototype, 'digInAd').mockResolvedValue({
      ...CLEAN_AD,
      colocation: true,
    })
    const t = fakes()
    const res = await run(t, dataV2('pap', body()))
    expect(res.status).toBe(400)
    expect(json(res)).toEqual({
      error: 'colocation',
      msg: 'colocation found',
      isIncompleteAd: true,
      incompleteAd: {
        id: '42',
        website: 'pap',
        url: 'https://www.pap.fr/annonce/42',
        city: 'paris',
      },
    })
    expect(t.saveIncomplete).toHaveBeenCalledTimes(1)
  })

  it('filtre sans correspondance : 422', async () => {
    mockExtractAd.mockResolvedValue(AD)
    vi.spyOn(DigService.prototype, 'digInAd').mockResolvedValue(CLEAN_AD)
    vi.spyOn(
      FilterFactory.prototype,
      'currentEncadrementFilter',
    ).mockReturnValue({
      find: () => Promise.resolve(undefined),
    } as never)
    const t = fakes()
    const res = await run(t, dataV2('pap', body()))
    expect(res.status).toBe(422)
    expect(json(res)).toMatchObject({ error: 'filter', msg: 'no match found' })
  })

  it('sans id : 400 {error:minimal} sans incompleteAd (rejet du mapping)', async () => {
    const t = fakes()
    const res = await run(t, dataV2('pap', body({ id: undefined })))
    expect(res.status).toBe(400)
    expect(json(res)).toEqual({
      error: 'minimal',
      msg: 'no more id for pap/chrome',
    })
    expect(mockExtractAd).not.toHaveBeenCalled()
    expect(t.saveIncomplete).not.toHaveBeenCalled()
  })

  it('ville inconnue : 400 badLocation + alerte #bad-location + incompleteAd', async () => {
    mockExtractAd.mockResolvedValue({ ...AD, cityLabel: 'zorglub' })
    const t = fakes()
    const res = await run(t, dataV2('pap', body()))
    expect(res.status).toBe(400)
    expect(json(res)).toMatchObject({ error: 'badLocation' })
    expect(json(res).incompleteAd).toEqual({
      id: '42',
      website: 'pap',
      url: 'https://www.pap.fr/annonce/42',
      city: null,
    })
    expect(t.send).toHaveBeenCalledWith(
      '#bad-location',
      expect.stringContaining('pap'),
    )
  })

  it('panne inattendue : 500 vide + Slack #errors', async () => {
    mockExtractAd.mockResolvedValue(AD)
    vi.spyOn(DigService.prototype, 'digInAd').mockRejectedValue(
      new TypeError('boom'),
    )
    const t = fakes()
    const res = await run(t, dataV2('pap', body()))
    expect(res.status).toBe(500)
    expect(res.body._tag).toBe('Empty')
    expect(t.send).toHaveBeenCalledWith(
      '#errors',
      expect.stringContaining('500'),
    )
    expect(t.saveIncomplete).not.toHaveBeenCalled()
  })

  it('garde /photos/ d’Orpi via le registre : 400 other', async () => {
    const t = fakes()
    const res = await run(t, dataV2('orpi', body({ id: 'photos-42' })))
    expect(res.status).toBe(400)
    expect(json(res)).toEqual({ error: 'other', msg: 'not a rent' })
    expect(mockExtractAd).not.toHaveBeenCalled()
  })

  it('site inconnu : 404', async () => {
    const t = fakes()
    const res = await run(t, dataV2('inconnu', body()))
    expect(res.status).toBe(404)
  })
})

describe('POST /:site/data — déprécié', () => {
  it('410 deprecated pour un site connu', async () => {
    const res = await Effect.runPromise(dataDeprecated('pap'))
    expect(res.status).toBe(410)
    expect((res.body as { text?: string }).text).toBe('deprecated')
  })

  it('404 pour un site inconnu', async () => {
    const res = await Effect.runPromise(dataDeprecated('inconnu'))
    expect(res.status).toBe(404)
  })
})

/**
 * Au travers du vrai HttpRouter (toWebHandler) : couvre les slugs d'URL
 * historiques et le parsing du body, pas seulement dataV2 en direct.
 */
describe('POST /:site/... au travers du HttpRouter', () => {
  const post = async (
    t: ReturnType<typeof fakes>,
    path: string,
    body: unknown,
  ) => {
    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        SitesRoute,
        HttpRouter.cors({ allowedHeaders: ['content-type'] }),
      ).pipe(Layer.provide(t.layer)),
    )
    await app.ready()
    const res = await app.handler(
      new Request(`http://x${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    )
    const out = { status: res.status, text: await res.text() }
    await app.dispose()
    return out
  }

  it('slug historique /logic-immo → analyse (400 minimal), pas 404', async () => {
    const t = fakes()
    const res = await post(t, '/logic-immo/data/v2', {
      id: '9',
      platform: 'chrome',
      noMoreData: true,
    })
    expect(res.status).toBe(400)
    expect(JSON.parse(res.text)).toEqual({
      error: 'minimal',
      msg: 'no more data for logicimmo/chrome',
    })
    expect(mockExtractAd).not.toHaveBeenCalled()
  })

  it('slug historique /lux-residence → analyse, pas 404', async () => {
    const t = fakes()
    const res = await post(t, '/lux-residence/data/v2', {
      id: '9',
      platform: 'chrome',
      noMoreData: true,
    })
    expect(res.status).toBe(400)
    expect(JSON.parse(res.text)).toEqual({
      error: 'minimal',
      msg: 'no more data for luxresidence/chrome',
    })
  })

  it('le WebsiteType nu (/logicimmo) n’est pas un slug : 404 comme avant', async () => {
    const t = fakes()
    const res = await post(t, '/logicimmo/data/v2', { id: '9' })
    expect(res.status).toBe(404)
  })

  it('corps sans data/url/platform : rejet métier minimal, pas 400 vide', async () => {
    const t = fakes()
    const res = await post(t, '/pap/data/v2', {
      id: '42',
      platform: 'chrome',
      noMoreData: true,
    })
    expect(res.status).toBe(400)
    expect(JSON.parse(res.text)).toEqual({
      error: 'minimal',
      msg: 'no more data for pap/chrome',
    })
  })

  it('POST /logic-immo/data → 410 deprecated', async () => {
    const t = fakes()
    const res = await post(t, '/logic-immo/data', { id: '9' })
    expect(res.status).toBe(410)
    expect(res.text).toBe('deprecated')
  })

  it('POST /pap/data → 410 deprecated', async () => {
    const t = fakes()
    const res = await post(t, '/pap/data', { id: '1' })
    expect(res.status).toBe(410)
    expect(res.text).toBe('deprecated')
  })

  it('slug inconnu → 404', async () => {
    const t = fakes()
    const res = await post(t, '/inconnu/data/v2', { id: '1' })
    expect(res.status).toBe(404)
  })
})

describe('GET /instagram-story/latest.jpg', () => {
  const get = async () => {
    const app = HttpRouter.toWebHandler(
      Layer.mergeAll(
        InstagramStoryRoute,
        HttpRouter.cors({ allowedHeaders: ['content-type'] }),
      ),
    )
    await app.ready()
    const res = await app.handler(
      new Request('http://x/instagram-story/latest.jpg', { method: 'GET' }),
    )
    const out = {
      status: res.status,
      contentType: res.headers.get('content-type'),
      cacheControl: res.headers.get('cache-control'),
      bytes: (await res.arrayBuffer()).byteLength,
    }
    await app.dispose()
    return out
  }

  it('404 tant qu’aucune image n’a été produite', async () => {
    setLatestInstagramStoryImage(undefined as never)
    const res = await get()
    expect(res.status).toBe(404)
  })

  it('200 image/jpeg + no-store une fois l’image produite (cron NameAndShameStory)', async () => {
    setLatestInstagramStoryImage(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.contentType).toBe('image/jpeg')
    expect(res.cacheControl).toBe('no-store')
    expect(res.bytes).toBe(4)
  })
})
