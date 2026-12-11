import { Effect } from 'effect'
import { Body } from '@interfaces/scrap-mapping'
import { WebsiteType } from '@services/websites/website'
import { AdRejected, Unexpected } from './errors'
import { SiteRegistry } from './registry'
import { Notifier, Rents } from './services'
import { analyse } from './website'

/**
 * Point d'entrée unique : remplace l'ancien Website.analyse/digData (plus
 * de réponse HTTP couplée). Le mapping du site vient du registre ; les effets de bord
 * (persistance, Slack) passent par les seams Rents / Notifier.
 */
export const Analyse = {
  run: (
    site: WebsiteType,
    body: Body,
  ): Effect.Effect<unknown, AdRejected | Unexpected, Rents | Notifier> =>
    analyse(site, body, () => SiteRegistry[site].mapping(body)),
}
