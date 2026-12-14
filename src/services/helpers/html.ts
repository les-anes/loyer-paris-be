import { parseHTML } from 'linkedom'
import type { WebsiteType } from '@services/websites/website'

/**
 * LPB-14 : jsdom -> linkedom. linkedom ne charge ni n'exécute aucun script
 * et ne parse pas les feuilles de style : aucun virtualConsole n'est requis.
 */

/**
 * LPB-5 : sur leboncoin, __NEXT_DATA__ embarque tout pageProps (dictionnaire
 * i18n messages, confidence, libertyData...) qui dwarf props.pageProps.ad.
 * On ne garde que props.pageProps.ad, re-sérialisé ; si absent ou illisible,
 * on retombe sur le contenu brut. Les autres plateformes gardent le blob
 * complet : leur schéma __NEXT_DATA__ n'est pas vérifié.
 */
function trimNextData(nextData: string, platform: WebsiteType): string {
  if (platform !== 'leboncoin') return nextData
  try {
    const ad = (
      JSON.parse(nextData) as {
        props?: { pageProps?: { ad?: unknown } }
      }
    )?.props.pageProps?.ad
    if (ad != null && typeof ad === 'object') return JSON.stringify(ad)
  } catch {
    // JSON illisible : on garde le contenu brut.
  }
  return nextData
}

/** Strip script/style/nav/footer, keep main text + JSON-LD + __NEXT_DATA__. */
export function reduceHtml(html: string, platform: WebsiteType): string {
  // L'extension envoie le `<body>` seul : sans `<html>`, linkedom en fait la
  // racine du document et `document.body` ne contient plus rien.
  const { document } = parseHTML(
    /<html[\s>]/i.test(html.slice(0, 1000))
      ? html
      : `<html><body>${html}</body></html>`,
  )

  const jsonLd = [
    ...document.querySelectorAll('script[type="application/ld+json"]'),
  ]
    .map((s) => s.textContent ?? '')
    .filter(Boolean)
    .join('\n')
  const nextData = trimNextData(
    document.querySelector('script#__NEXT_DATA__')?.textContent?.trim() ?? '',
    platform,
  )

  // On capture d'abord les données structurées, puis on retire TOUS les
  // scripts du DOM : body.textContent réinclurait sinon leur contenu une
  // seconde fois sous TEXT. <template> aussi : jsdom garde son contenu dans
  // un fragment à part (hors textContent), linkedom le mettrait dans TEXT.
  document
    .querySelectorAll(
      'script, style, nav, footer, header, noscript, iframe, template',
    )
    .forEach((el) => el.remove())

  const main = document.querySelector('main') ?? document.body
  const text = (main?.textContent ?? '').replace(/\s+/g, ' ').trim()

  return [
    jsonLd ? `JSON-LD:\n${jsonLd}` : '',
    nextData ? `__NEXT_DATA__:\n${nextData}` : '',
    text ? `TEXT:\n${text}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
}
