import path from 'node:path'
import sharp, { OverlayOptions } from 'sharp'

export type InstagramStoryData = {
  city: string
  website: string
  maxPrice: number
  observedPrice: number
}

const WIDTH = 1080
const HEIGHT = 1920

const escapeXml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

const formatPrice = (value: number): string =>
  new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value)

export async function createInstagramStoryImage(
  data: InstagramStoryData,
): Promise<Buffer> {
  const yellow = '#fdcd56'
  const white = '#ffffff'
  const grey = '#9e9e9e'
  const excess = formatPrice(data.observedPrice - data.maxPrice)

  const background = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">
      <rect width="${WIDTH}" height="${HEIGHT}" fill="#050505"/>
      <rect x="80" y="260" width="920" height="2" fill="#222222"/>
      <rect x="80" y="596" width="920" height="380" rx="32" fill="${yellow}"/>
      <rect x="80" y="1024" width="920" height="390" rx="32" fill="#1b1b1b"/>
      <line x1="120" y1="1219" x2="960" y2="1219" stroke="#333333"/>
      <rect x="80" y="1520" width="920" height="132" rx="66" fill="${yellow}"/>
      <path d="M914 1570 L930 1586 L914 1602 M898 1586 H930" fill="none" stroke="#050505" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  `)

  // Render with the bundled site fonts so the server needs no installed Garnett.
  const text = async (
    value: string,
    left: number,
    top: number,
    size: number,
    color = white,
    bold = false,
    maxWidth = 920,
  ): Promise<OverlayOptions> => {
    const rendered = await sharp({
      text: {
        text: `<span foreground="${color}">${escapeXml(value)}</span>`,
        font: `Garnett${bold ? ' Bold' : ''} ${size}`,
        fontfile: path.join(
          // relatif à la racine du projet (cwd) : identique en dev (tsx) et dans le bundle
          path.resolve('src/assets/fonts'),
          `Garnett-${bold ? 'Bold' : 'Regular'}.ttf`,
        ),
        dpi: 72,
        rgba: true,
      },
    })
      .png()
      .toBuffer()

    return {
      input: await sharp(rendered)
        .resize({ width: maxWidth, withoutEnlargement: true })
        .toBuffer(),
      left,
      top,
    }
  }

  const overlays = await Promise.all([
    text('Encadrement', 80, 158, 44, yellow, true),
    text('LE REPÉRAGE DU JOUR', 80, 312, 24, grey),
    text(data.city, 80, 370, 80, white, true),
    text(`Source : ${data.website}`, 80, 484, 30, grey),
    text('DÉPASSEMENT ESTIMÉ', 120, 640, 28, '#050505', true, 840),
    text(`+${excess} €`, 120, 712, 132, '#050505', true, 840),
    text('par mois, hors charges', 120, 890, 30, '#050505', false, 840),
    text('Loyer observé · hors charges', 120, 1064, 28, grey, false, 840),
    text(
      `${formatPrice(data.observedPrice)} € / mois`,
      120,
      1120,
      54,
      white,
      true,
      840,
    ),
    text('Plafond estimé · hors charges', 120, 1258, 28, grey, false, 840),
    text(
      `${formatPrice(data.maxPrice)} € / mois`,
      120,
      1314,
      54,
      yellow,
      true,
      840,
    ),
    text('Retrouvez les annonces sur', 80, 1464, 28, grey),
    text(
      'selection.encadrement-loyers.fr',
      120,
      1568,
      34,
      '#050505',
      true,
      748,
    ),
    text('Annonce collectée dans les dernières 24 heures.', 80, 1702, 24, grey),
    text(
      'Estimation automatisée à vérifier au cas par cas.',
      80,
      1746,
      24,
      grey,
    ),
  ])

  return sharp(background).composite(overlays).jpeg({ quality: 90 }).toBuffer()
}

let latestInstagramStoryImage: Buffer | undefined

export const setLatestInstagramStoryImage = (image: Buffer): void => {
  latestInstagramStoryImage = image
}

export const getLatestInstagramStoryImage = (): Buffer | undefined =>
  latestInstagramStoryImage
