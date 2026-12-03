import { PARTICULIER, Website, WebsiteType } from '@services/websites/website'

export class LeBonCoin extends Website {
  website: WebsiteType = 'leboncoin'
  defaultRenter: string = PARTICULIER
}
