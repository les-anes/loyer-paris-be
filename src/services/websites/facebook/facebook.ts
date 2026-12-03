import { PARTICULIER, Website, WebsiteType } from '@services/websites/website'

export class Facebook extends Website {
  website: WebsiteType = 'facebook'
  renter: string = PARTICULIER
}
