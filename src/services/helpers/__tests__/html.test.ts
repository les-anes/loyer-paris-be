import { reduceHtml } from '@services/helpers/html'
import type { WebsiteType } from '@services/websites/website'
import fixtures from './fixtures/reduce-html-parity.json'

/**
 * LPB-14 — parité jsdom -> linkedom : le output réduit doit être identique
 * à celui de l'ancienne implémentation jsdom sur les fixtures existantes.
 * Les `expected` du fichier fixture ont été capturés avec jsdom (voir
 * src/test-utils/lpb14-gen-fixtures.ts, exécuté avant la migration).
 */
describe('reduceHtml — parité linkedom vs jsdom (LPB-14)', () => {
  it.each(
    fixtures.map((f) => ({
      name: f.name,
      html: f.html,
      platform: f.platform as WebsiteType,
      expected: f.expected,
    })),
  )('réduit identique à jsdom : $name', ({ html, platform, expected }) => {
    expect(reduceHtml(html, platform)).toBe(expected)
  })
})
