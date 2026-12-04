import { Ad } from '@interfaces/ad'
import { Body } from '@interfaces/scrap-mapping'
import { WEBSITE_LIST, Website, WebsiteType } from '@services/websites/website'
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

export interface SiteConfig {
  readonly website: WebsiteType
  /**
   * Mapping scraping du site. Construit depuis la sous-classe Website : c'est
   * elle qui porte la config (plateforme, renter forcé/repli, garde /photos/
   * d'Orpi) — aucune logique par site ici.
   */
  readonly mapping: (body: Body) => Promise<Ad>
}

type WebsiteCtor = new (res: unknown, props: { body: Body }) => Website

const fromSubclass =
  (Ctor: WebsiteCtor) =>
  (body: Body): Promise<Ad> =>
    new Ctor(null, { body }).mapping()

/** Un site par entrée de WEBSITE_LIST ; la sous-classe fait office de config. */
export const SiteRegistry: Record<WebsiteType, SiteConfig> = {
  avendrealouer: {
    website: 'avendrealouer',
    mapping: fromSubclass(Avendrealouer),
  },
  bellesdemeures: {
    website: 'bellesdemeures',
    mapping: fromSubclass(BellesDemeures),
  },
  bienici: { website: 'bienici', mapping: fromSubclass(BienIci) },
  facebook: { website: 'facebook', mapping: fromSubclass(Facebook) },
  fnaim: { website: 'fnaim', mapping: fromSubclass(Fnaim) },
  foncia: { website: 'foncia', mapping: fromSubclass(Foncia) },
  gensdeconfiance: {
    website: 'gensdeconfiance',
    mapping: fromSubclass(Gensdeconfiance),
  },
  leboncoin: { website: 'leboncoin', mapping: fromSubclass(LeBonCoin) },
  lefigaro: { website: 'lefigaro', mapping: fromSubclass(LeFigaro) },
  locservice: { website: 'locservice', mapping: fromSubclass(Locservice) },
  logicimmo: { website: 'logicimmo', mapping: fromSubclass(LogicImmo) },
  luxresidence: {
    website: 'luxresidence',
    mapping: fromSubclass(LuxResidence),
  },
  orpi: { website: 'orpi', mapping: fromSubclass(Orpi) },
  pap: { website: 'pap', mapping: fromSubclass(Pap) },
  seloger: { website: 'seloger', mapping: fromSubclass(SeLoger) },
  superimmo: { website: 'superimmo', mapping: fromSubclass(Superimmo) },
}

export const isSite = (site: string): site is WebsiteType =>
  site in SiteRegistry

/**
 * Slugs d'URL historiques (montages Express de src/index.ts) : seuls
 * /logic-immo et /lux-residence diffèrent du WebsiteType.
 */
export const siteSlug = (website: WebsiteType): string =>
  website === 'logicimmo'
    ? 'logic-immo'
    : website === 'luxresidence'
      ? 'lux-residence'
      : website

/** Inverse : slug d'URL → WebsiteType (undefined si slug inconnu). */
export const siteFromSlug = (slug: string): WebsiteType | undefined =>
  WEBSITE_LIST.find((w) => siteSlug(w) === slug)
