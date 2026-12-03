import fs from 'node:fs'
import path from 'node:path'
import { LeboncoinScraping } from '../leboncoin.scraping'

describe('LeboncoinScraping', () => {
  const ad = `
    <h1 data-qa-id="adview_title">Appartement 2 pièces</h1>
    <div data-qa-id="adview_price">900 €</div>
    <div data-qa-id="adview_description_container">Proche des commerces.</div>
  `

  it('extracts the values from the reported rental criterion layout', () => {
    const html = fs.readFileSync(
      path.join(__dirname, 'rental-criteria.html'),
      'utf8',
    )

    expect(LeboncoinScraping.scrap(html)).toMatchObject({
      surface: '40 m²',
      rooms: '2',
      furnished: 'Meublé',
      isHouse: false,
    })
  })

  it('recognizes a house in the current criterion layout', () => {
    const html = fs
      .readFileSync(path.join(__dirname, 'rental-criteria.html'), 'utf8')
      .replaceAll('Appartement', 'Maison')

    expect(LeboncoinScraping.scrap(html)?.isHouse).toBe(true)
  })

  it('preserves extraction from the older nested value containers', () => {
    const html = `
      ${ad}
      <article id="grid"><article><div>
        <div data-qa-id="criteria_item_square"><div><div><div><p>32 m²</p></div></div></div></div>
        <div data-qa-id="criteria_item_rooms"><div><div><div><p>1</p></div></div></div></div>
        <div data-qa-id="criteria_item_furnished"><div><div><div><p>Non meublé</p></div></div></div></div>
        <div data-qa-id="criteria_item_real_estate_type"><div><div><div><p>Maison</p></div></div></div></div>
      </div></article></article>
    `

    expect(LeboncoinScraping.scrap(html)).toMatchObject({
      surface: '32 m²',
      rooms: '1',
      furnished: 'Non meublé',
      isHouse: true,
    })
  })

  it('rejects the reported commercial sale before mapping it as a rental', () => {
    const html = fs.readFileSync(
      path.join(__dirname, 'commercial-sale.html'),
      'utf8',
    )

    expect(LeboncoinScraping.scrap(html)).toBeNull()
  })

  it.each([
    'bureaux_commerces',
    'ventes_immobilieres',
    'locations_saisonnieres',
    'colocations',
  ])('rejects category %s regardless of title or price', (category) => {
    const html = `
        <nav data-spark-component="breadcrumb">
          <a href="/c/${category}">Catégorie</a>
        </nav>
        ${ad}
        <aside><a href="/c/locations">Autres annonces de location</a></aside>
      `

    expect(LeboncoinScraping.scrap(html)).toBeNull()
  })

  it.each([
    '/c/locations',
    '/cl/locations/cp_paris_75001',
    'https://www.leboncoin.fr/c/locations',
  ])('accepts a housing rental identified by %s', (href) => {
    const html = `
        <nav data-spark-component="breadcrumb"><a href="${href}">Locations</a></nav>
        ${ad}
        <aside><a href="/c/bureaux_commerces">Local commercial à vendre</a></aside>
      `

    expect(LeboncoinScraping.scrap(html)).toMatchObject({
      subject: 'Appartement 2 pièces',
      price: '900 €',
    })
  })

  it('also recognizes category links in a legacy schema.org breadcrumb', () => {
    expect(
      LeboncoinScraping.scrap(`
        <ol itemtype="https://schema.org/BreadcrumbList">
          <li><a href="/c/ventes_immobilieres">Ventes immobilières</a></li>
        </ol>
        ${ad}
      `),
    ).toBeNull()
  })

  it('keeps accepting older payloads without a category breadcrumb', () => {
    expect(LeboncoinScraping.scrap(ad)).toMatchObject({
      subject: 'Appartement 2 pièces',
      price: '900 €',
    })
  })
})
