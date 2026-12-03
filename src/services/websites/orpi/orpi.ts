import { Ad } from '@interfaces/ad'
import { ERROR_CODE } from '@services/api/errors'
import { Website, WebsiteType } from '@services/websites/website'

export class Orpi extends Website {
  website: WebsiteType = 'orpi'

  // Garde de master (orpi.ts:20) : une page de photos n'est pas une annonce
  // louable — rejetée avant tout appel au modèle.
  async mapping(): Promise<Ad> {
    if (this.body.id?.match(/photos/g)?.length) {
      throw { error: ERROR_CODE.Other, msg: 'not a rent' }
    }
    return super.mapping()
  }
}
