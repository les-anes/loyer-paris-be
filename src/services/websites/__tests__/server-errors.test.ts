import type { Mock } from 'vitest'
import * as Sentry from '@sentry/node'
import { Response } from 'express'
import { Ad } from '@interfaces/ad'
import { ERROR_CODE } from '@services/api/errors'
import { runtime } from '@core/runtime'
import { GeocoderUnavailable } from '@core/errors'
import { DigService } from '@services/diggers/dig'
import { extractAd } from '@services/extraction/extract-ad'
import { Website, WebsiteType } from '@services/websites/website'

vi.mock('@db/db', () => ({
  EmpriseBatie: {},
  IncompleteRent: vi.fn(),
  Rent: vi.fn(),
}))
vi.mock('@services/extraction/extract-ad')

const mockExtractAd = extractAd as Mock

const AD: Ad = {
  id: '42',
  cityLabel: 'paris',
  address: '16 boulevard voltaire',
  description: 'Appartement',
  price: 1500,
  surface: 60,
}

class WebsiteProbe extends Website {
  website: WebsiteType = 'orpi'
}

function createWebsite() {
  const res = { json: vi.fn(), status: vi.fn().mockReturnThis() }
  const website = new WebsiteProbe(res as unknown as Response, {
    body: {
      id: AD.id,
      platform: 'chrome',
      url: 'https://www.orpi.com/annonce/42?tracking=1',
      data: JSON.stringify(
        '<html><body><main>Annonce orpi</main></body></html>',
      ),
    },
  })
  return { website, res }
}

describe('Website — server error reporting', () => {
  beforeEach(() => {
    mockExtractAd.mockResolvedValue(AD)
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => vi.restoreAllMocks())

  it('reports the geocoding failure to Sentry with its message and stack', async () => {
    vi.spyOn(runtime, 'runPromise').mockRejectedValue(
      new GeocoderUnavailable({ msg: 'Gateway timeout', status: 504 }),
    )
    const { website, res } = createWebsite()

    const error: unknown = await website.analyse().catch((err: unknown) => err)

    expect(error).toMatchObject({
      error: ERROR_CODE.ApiAdresseError,
      msg: 'Gateway timeout',
      status: 504,
      incompleteAd: {
        id: AD.id,
        website: 'orpi',
        url: 'https://www.orpi.com/annonce/42',
        city: 'paris',
      },
    })
    const client = new Sentry.NodeClient({
      integrations: [],
      transport: Sentry.makeNodeTransport,
      stackParser: Sentry.defaultStackParser,
    })
    const event = await client.eventFromException(error, {
      syntheticException: new Error('Sentry capture'),
    })

    expect(event.exception.values[0]).toMatchObject({
      type: 'Error',
      value: 'Gateway timeout',
    })
    expect(event.exception.values[0].stacktrace.frames).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          filename: expect.stringContaining('address-service.ts'),
        }),
      ]),
    )
    expect(res.json).not.toHaveBeenCalled()
  })

  it('preserves native errors when adding the ad context', async () => {
    const failure = new TypeError('Unexpected geocoding response')
    vi.spyOn(DigService.prototype, 'digInAd').mockRejectedValue(failure)
    const { website } = createWebsite()

    await expect(website.analyse()).rejects.toBe(failure)
    expect(failure).toHaveProperty('incompleteAd.id', AD.id)
  })

  it('still responds with 400 for an unsupported city', async () => {
    const { website, res } = createWebsite()
    vi.spyOn(website, 'mapping').mockResolvedValue({
      ...AD,
      cityLabel: 'zorglub',
    })

    const geocode = vi.spyOn(runtime, 'runPromise')
    await website.analyse()

    expect(res.status).toHaveBeenCalledWith(400)
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ error: ERROR_CODE.BadLocation }),
    )
    expect(geocode).not.toHaveBeenCalled()
  })
})
