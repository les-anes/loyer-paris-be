import { PARTICULIER, Website, WebsiteType } from '@services/websites/website'

export class Pap extends Website {
  website: WebsiteType = 'pap'
  renter: string = PARTICULIER
}
