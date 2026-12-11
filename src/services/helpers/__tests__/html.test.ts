import { reduceHtml } from '@services/helpers/html'
import type { WebsiteType } from '@services/websites/website'
import fixtures from './fixtures/reduce-html-parity.json'

/**
 * LPB-14 — parité jsdom -> linkedom : le output réduit doit être identique
 * à celui de l'ancienne implémentation jsdom sur les fixtures existantes.
 * Les `expected` du fichier fixture ont été capturés en exécutant le vrai
 * reduceHtml jsdom (copie du code pre-LPB-14) avant la migration.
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

/**
 * L'extension envoie le `<body>` rendu seul, sans `<html>` : c'est le payload
 * réel de la prod. linkedom prenait alors `<body>` pour la racine et renvoyait
 * un TEXT vide (régression LPB-14 vue sur PAP et Bien'ici).
 */
describe('reduceHtml — payload réel : <body> seul', () => {
  const body = (inner: string) =>
    `<body><header>menu</header><div><h1>Studio</h1><p>Loyer 930 € 29 m²</p></div><footer>pied</footer>${inner}</body>`

  it('garde le texte de la page quand il n y a pas de <main>', () => {
    const text = reduceHtml(body(''), 'pap')
    expect(text).toContain('Loyer 930 € 29 m²')
    expect(text).not.toContain('menu')
    expect(text).not.toContain('pied')
  })

  it('même résultat avec ou sans <html> autour du <body>', () => {
    const bare = reduceHtml(body(''), 'bienici')
    const wrapped = reduceHtml(
      `<html><head></head>${body('')}</html>`,
      'bienici',
    )
    expect(bare).toBe(wrapped)
  })
})
