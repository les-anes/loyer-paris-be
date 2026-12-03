export interface Body {
  noMoreData?: boolean
  platform: string
  id: string
  url: string
  /** HTML rendu de la page d'annonce, passé tel quel à `extractAd`. */
  data: string
}
