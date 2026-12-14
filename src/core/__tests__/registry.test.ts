import type { Mock } from 'vitest'
import { Ad } from '@interfaces/ad'
import { Body } from '@interfaces/scrap-mapping'
import { PARTICULIER, WEBSITE_LIST } from '@services/websites/website'
import { extractAd } from '@services/extraction/extract-ad'
import { closeDbConnections } from '@test-utils/website-test-harness'
import { isSite, siteFromSlug, siteSlug, SiteRegistry } from '../registry'

vi.mock('@services/extraction/extract-ad')

const mockExtractAd = extractAd as Mock

afterAll(closeDbConnections)
afterEach(() => vi.restoreAllMocks())
beforeEach(() => {
  mockExtractAd.mockReset()
})

const body = (over: Partial<Body> = {}): Body => ({
  id: '42',
  platform: 'chrome',
  url: 'https://exemple.com/a/42',
  data: JSON.stringify('<html><body>Annonce</body></html>'),
  ...over,
})

const fakeAd = (over: Partial<Ad> = {}): Ad => ({
  id: '',
  cityLabel: 'paris 11e (75011)',
  description: 'Bel appartement.',
  price: 1200,
  surface: 45,
  ...over,
})

describe('SiteRegistry — un site par entrée de WEBSITE_LIST', () => {
  it('couvre les 16 sites', () => {
    expect(Object.keys(SiteRegistry).sort()).toEqual([...WEBSITE_LIST].sort())
    for (const site of WEBSITE_LIST) {
      expect(isSite(site)).toBe(true)
      expect(SiteRegistry[site].website).toBe(site)
    }
    expect(isSite('inconnu')).toBe(false)
  })

  it('slugs d’URL historiques : /logic-immo et /lux-residence résolus', () => {
    expect(siteSlug('logicimmo')).toBe('logic-immo')
    expect(siteSlug('luxresidence')).toBe('lux-residence')
    expect(siteSlug('pap')).toBe('pap')
    expect(siteFromSlug('logic-immo')).toBe('logicimmo')
    expect(siteFromSlug('lux-residence')).toBe('luxresidence')
    expect(siteFromSlug('pap')).toBe('pap')
    // le WebsiteType nu n'est pas un slug d'URL
    expect(siteFromSlug('logicimmo')).toBeUndefined()
    expect(siteFromSlug('inconnu')).toBeUndefined()
  })

  it('chaque mapping passe la plateforme du site à extractAd', async () => {
    mockExtractAd.mockResolvedValue(fakeAd())
    await SiteRegistry.seloger.mapping(body())
    expect(mockExtractAd).toHaveBeenCalledWith(expect.any(String), 'seloger')
  })

  it('garde /photos/ d’Orpi : rejetée avant extractAd, via le registre', async () => {
    await expect(
      SiteRegistry.orpi.mapping(body({ id: 'photos-42' })),
    ).rejects.toEqual({ error: 'other', msg: 'not a rent' })
    expect(mockExtractAd).not.toHaveBeenCalled()
  })

  it('renter forcé du site (pap) prioritaire sur celui extrait', async () => {
    mockExtractAd.mockResolvedValue(fakeAd({ renter: 'Agence' }))
    const ad = await SiteRegistry.pap.mapping(body())
    expect(ad.renter).toBe(PARTICULIER)
  })

  it('renter de repli du site (leboncoin) quand la page n’en montre pas', async () => {
    mockExtractAd.mockResolvedValue(fakeAd({ renter: undefined }))
    const ad = await SiteRegistry.leboncoin.mapping(body())
    expect(ad.renter).toBe(PARTICULIER)
  })
})
