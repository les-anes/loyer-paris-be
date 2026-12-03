import { LeboncoinMapping } from '@interfaces/scrap-mapping'
import { virtualConsole } from '@services/helpers/jsdome'
import jsdom from 'jsdom'
const { JSDOM } = jsdom

export class LeboncoinScraping {
  static scrap(data: string): LeboncoinMapping {
    const { document } = new JSDOM(data, {
      virtualConsole: virtualConsole(),
    }).window

    // Only inspect the listing breadcrumb: recommendation links can point to
    // other categories and must not affect the current ad's classification.
    const categories = [
      ...document.querySelectorAll<HTMLAnchorElement>(
        '[data-spark-component="breadcrumb"] a[href], [itemtype="https://schema.org/BreadcrumbList"] a[href]',
      ),
    ]
      .map((link) => {
        const pathname = new URL(link.href, 'https://www.leboncoin.fr').pathname
        return pathname.match(/^\/(?:c|cl)\/([^/]+)/)?.[1]
      })
      .filter(Boolean)

    if (categories.length > 0 && !categories.includes('locations')) {
      return null
    }

    const subject = document.querySelector('[data-qa-id=adview_title]')
    const body = document.querySelector(
      '[data-qa-id=adview_description_container]',
    )

    const price = document.querySelector('[data-qa-id=adview_price]')
    const renter = document.querySelector('#aside > section > div > div > div')
    const hasCharges = document.querySelector(
      '[data-qa-id=adview_price] > div p.text-caption',
    )
    const cityLabel = [
      ...document.querySelectorAll(
        '#mainContent > div > div > nav > div > div > nav > ol > li',
      ),
    ]
      .map((el, index) => {
        return index !==
          [
            ...document.querySelectorAll(
              '#mainContent > div > div > nav > div > div > nav > ol > li',
            ),
          ].length -
            1
          ? el.textContent
          : ''
      })
      .join(' ')

    // Current criterion values have a title attribute, unlike their labels.
    // Older payloads use the nested value container instead.
    const criterionValue = (name: string): Element | null =>
      document.querySelector(`[data-qa-id="criteria_item_${name}"] p[title]`) ??
      document.querySelector(
        `#grid > article div div[data-qa-id="criteria_item_${name}"] > div > div div p`,
      )

    const surface = criterionValue('square')
    const rooms = criterionValue('rooms')
    const furnished = criterionValue('furnished')
    const isHouse = criterionValue('real_estate_type')

    const dpe = document.querySelector(
      '#grid > article div div[data-qa-id=criteria_item_energy_rate] .styles_active__2SvNh',
    )

    if ((!subject && !body) || !price) {
      return null
    }

    return {
      id: null,
      body: body ? body.textContent : '',
      hasCharges: hasCharges?.textContent === 'Charges comprises',
      cityLabel,
      dpe: dpe?.textContent,
      furnished: furnished?.textContent,
      price: price?.textContent,
      renter: renter?.textContent,
      rooms: rooms?.textContent,
      subject: subject?.textContent,
      surface: surface?.textContent,
      isHouse: isHouse?.textContent?.includes('Maison') || false,
    }
  }
}
