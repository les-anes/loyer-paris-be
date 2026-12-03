import { PARTICULIER, Website, WebsiteType } from '@services/websites/website'

export class Locservice extends Website {
  website: WebsiteType = 'locservice'
  renter: string = PARTICULIER
}
