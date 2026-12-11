import { Ad } from '@interfaces/ad'
import { Body } from '@interfaces/scrap-mapping'
import { ERROR_CODE } from '@services/api/errors'
import { extractAd } from '@services/extraction/extract-ad'

export const DPE_LIST = ['A', 'B', 'C', 'D', 'E', 'F', 'G']
export const PARTICULIER = 'Particulier'

export const WEBSITE_LIST = [
  'bellesdemeures',
  'bienici',
  'facebook',
  'fnaim',
  'gensdeconfiance',
  'leboncoin',
  'lefigaro',
  'locservice',
  'logicimmo',
  'luxresidence',
  'orpi',
  'pap',
  'seloger',
  'superimmo',
  'foncia',
  'avendrealouer',
] as const

export const FUNNIEST_WEBSITES = ['bellesdemeures', 'luxresidence']
export type WebsiteType = (typeof WEBSITE_LIST)[number]

/**
 * Config d'un site de scraping. Seul `mapping()` reste ici : le pipeline
 * d'analyse (dig → filtre → persistance → sérialisation) et la réponse HTTP
 * vivent dans `src/core` (`analyse.ts` / `website.ts` / `routes.ts`), plus de
 * couplage Express (`res`).
 */
export abstract class Website {
  website: WebsiteType = null
  /** Type d'annonceur forcé pour ce site (prioritaire sur celui extrait). */
  renter: string = null
  /** Type d'annonceur de repli quand la page n'en montre aucun. */
  defaultRenter: string = null
  body: Body = null

  constructor(props: { body: Body }) {
    this.body = props.body
  }

  /**
   * LPB-3 : un seul mapping pour tous les sites. `body.data` reste la chaîne
   * encodée en JSON telle que POSTée par l'extension (contrat inchangé) ; le
   * HTML décodé est passé à `extractAd` (LLM). L'id faisant foi vient du body
   * de la requête, pas de la page.
   */
  async mapping(): Promise<Ad> {
    if (!this.body.id) {
      throw {
        error: ERROR_CODE.Minimal,
        msg: `no more id for ${this.website}/${this.body.platform}`,
      }
    }

    if (this.body.noMoreData) {
      throw {
        error: ERROR_CODE.Minimal,
        msg: `no more data for ${this.website}/${this.body.platform}`,
      }
    }

    const ad = await extractAd(JSON.parse(this.body.data), this.website)

    if (!ad) {
      throw { error: ERROR_CODE.Other, msg: 'not a rent' }
    }

    return {
      ...ad,
      id: this.body.id,
      renter: this.renter ?? ad.renter ?? this.defaultRenter ?? undefined,
    }
  }
}
