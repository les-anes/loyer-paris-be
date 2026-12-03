import { PARTICULIER, Website, WebsiteType } from '@services/websites/website'

export class Gensdeconfiance extends Website {
  website: WebsiteType = 'gensdeconfiance'
  renter: string = PARTICULIER
}
