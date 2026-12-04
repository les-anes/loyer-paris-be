import type { Mock } from 'vitest'
import { Ad } from '@interfaces/ad'
import { Body } from '@interfaces/scrap-mapping'
import { ERROR_CODE } from '@services/api/errors'
import { extractAd } from '@services/extraction/extract-ad'
import { Avendrealouer } from '@services/websites/avendrealouer/avendrealouer'
import { BellesDemeures } from '@services/websites/bellesdemeures/bellesdemeures'
import { BienIci } from '@services/websites/bienici/bienici'
import { Facebook } from '@services/websites/facebook/facebook'
import { Fnaim } from '@services/websites/fnaim/fnaim'
import { Foncia } from '@services/websites/foncia/foncia'
import { Gensdeconfiance } from '@services/websites/gensdeconfiance/gensdeconfiance'
import { LeBonCoin } from '@services/websites/leboncoin/leboncoin'
import { LeFigaro } from '@services/websites/lefigaro/lefigaro'
import { Locservice } from '@services/websites/locservice/locservice'
import { LogicImmo } from '@services/websites/logicimmo/logicimmo'
import { LuxResidence } from '@services/websites/lux-residence/lux-residence'
import { Orpi } from '@services/websites/orpi/orpi'
import { Pap } from '@services/websites/pap/pap'
import { SeLoger } from '@services/websites/seloger/seloger'
import { Superimmo } from '@services/websites/superimmo/superimmo'
import { PARTICULIER, Website, WebsiteType } from '@services/websites/website'
import {
  closeDbConnections,
  mockExpressResponse,
} from '@test-utils/website-test-harness'
import { Response } from 'express'

vi.mock('@services/extraction/extract-ad')

const mockExtractAd = extractAd as Mock

afterAll(closeDbConnections)
afterEach(() => vi.restoreAllMocks())
beforeEach(() => {
  mockExtractAd.mockReset()
})

const HTML =
  '<html><body><main>Appartement 2 pièces, 1 200 €, 45 m², Paris 11e</main></body></html>'

/** Contrat réseau inchangé : l'extension POSTe le HTML encodé en JSON. */
const DATA = JSON.stringify(HTML)

/** extractAd ne fournit pas d'id fiable : l'appelant pose celui du body. */
const fakeAd = (over: Partial<Ad> = {}): Ad => ({
  id: '',
  cityLabel: 'paris 11e (75011)',
  description: 'Bel appartement lumineux à Paris.',
  price: 1200,
  surface: 45,
  ...over,
})

type WebsiteCtor = new (
  res: Response,
  props: { body: Body; id?: string },
) => Website

// [classe, website, renter forcé, renter de repli] configurés sur le site
const SITES: Array<[WebsiteCtor, WebsiteType, string, string]> = [
  [Avendrealouer, 'avendrealouer', null, null],
  [BellesDemeures, 'bellesdemeures', null, null],
  [BienIci, 'bienici', null, null],
  [Facebook, 'facebook', PARTICULIER, null],
  [Fnaim, 'fnaim', null, null],
  [Foncia, 'foncia', 'foncia', null],
  [Gensdeconfiance, 'gensdeconfiance', PARTICULIER, null],
  [LeBonCoin, 'leboncoin', null, PARTICULIER],
  [LeFigaro, 'lefigaro', null, null],
  [Locservice, 'locservice', PARTICULIER, null],
  [LogicImmo, 'logicimmo', null, PARTICULIER],
  [LuxResidence, 'luxresidence', null, null],
  [Orpi, 'orpi', null, null],
  [Pap, 'pap', PARTICULIER, null],
  [SeLoger, 'seloger', null, null],
  [Superimmo, 'superimmo', null, null],
]

const withBody = (
  WebsiteClass: WebsiteCtor,
  body: Partial<Body> = {},
): Website =>
  new WebsiteClass(mockExpressResponse(), {
    body: {
      id: '234523',
      platform: 'chrome',
      url: 'https://exemple.com/annonce/234523',
      data: DATA,
      ...body,
    },
  })

describe('Website.mapping — couture extractAd, tous sites', () => {
  describe.each(SITES)(
    '%s',
    (WebsiteClass, website, renterForced, renterDefault) => {
      it('décode le body et passe le HTML à extractAd avec la plateforme', async () => {
        mockExtractAd.mockResolvedValue(fakeAd())

        await withBody(WebsiteClass).mapping()

        expect(mockExtractAd).toHaveBeenCalledTimes(1)
        expect(mockExtractAd).toHaveBeenCalledWith(HTML, website)
      })

      it('rend l’Ad extrait en posant l’id du body', async () => {
        mockExtractAd.mockResolvedValue(
          fakeAd({ id: 'id-de-la-page', price: 1200, surface: 45 }),
        )

        const ad = await withBody(WebsiteClass).mapping()

        expect(ad).toMatchObject({
          id: '234523',
          cityLabel: 'paris 11e (75011)',
          price: 1200,
          surface: 45,
        })
      })

      it('prend le renter forcé du site, sinon celui extrait, sinon le repli du site', async () => {
        mockExtractAd.mockResolvedValue(fakeAd({ renter: 'Agence' }))
        await expect(withBody(WebsiteClass).mapping()).resolves.toMatchObject({
          renter: renterForced ?? 'Agence',
        })

        mockExtractAd.mockResolvedValue(fakeAd({ renter: undefined }))
        const ad = await withBody(WebsiteClass).mapping()
        expect(ad.renter).toBe(renterForced ?? renterDefault ?? undefined)
      })

      it('refuse une annonce sans identifiant sans appeler le modèle', async () => {
        await expect(
          withBody(WebsiteClass, { id: undefined }).mapping(),
        ).rejects.toEqual({
          error: ERROR_CODE.Minimal,
          msg: `no more id for ${website}/chrome`,
        })

        expect(mockExtractAd).not.toHaveBeenCalled()
      })

      it('refuse une annonce déjà épuisée sans appeler le modèle', async () => {
        await expect(
          withBody(WebsiteClass, { noMoreData: true }).mapping(),
        ).rejects.toEqual({
          error: ERROR_CODE.Minimal,
          msg: `no more data for ${website}/chrome`,
        })

        expect(mockExtractAd).not.toHaveBeenCalled()
      })

      it('refuse une page non locative (extractAd rend null)', async () => {
        mockExtractAd.mockResolvedValue(null)

        await expect(withBody(WebsiteClass).mapping()).rejects.toEqual({
          error: ERROR_CODE.Other,
          msg: 'not a rent',
        })
      })

      it('propage l’erreur levée par extractAd', async () => {
        mockExtractAd.mockRejectedValue({
          error: ERROR_CODE.Price,
          msg: 'extractAd: prix hors bornes',
        })

        await expect(withBody(WebsiteClass).mapping()).rejects.toEqual({
          error: ERROR_CODE.Price,
          msg: 'extractAd: prix hors bornes',
        })
      })
    },
  )
})

describe('Orpi — garde /photos/ de master', () => {
  it('refuse une page de photos avant d’appeler extractAd', async () => {
    await expect(withBody(Orpi, { id: 'photos-42' }).mapping()).rejects.toEqual(
      {
        error: ERROR_CODE.Other,
        msg: 'not a rent',
      },
    )

    expect(mockExtractAd).not.toHaveBeenCalled()
  })
})
