import { PARTICULIER, Website, WebsiteType } from '@services/websites/website'

export class LogicImmo extends Website {
  website: WebsiteType = 'logicimmo'
  defaultRenter: string = PARTICULIER
}
