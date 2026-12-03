import { generateObject, generateText } from 'ai'
import { Ad } from '@interfaces/ad'
import { ERROR_CODE } from '@services/api/errors'
import { PrettyLog } from '@services/helpers/pretty-log'
import { Slack } from '@messenger/slack'
import { extractAd } from '../extract-ad'

jest.mock('ai', () => ({
  generateObject: jest.fn(),
  generateText: jest.fn(),
}))

// Package ESM-only : on ne construit jamais le vrai provider, le modèle est mocké.
jest.mock('@ai-sdk/deepseek', () => ({
  createDeepSeek: jest.fn(() => jest.fn()),
}))

// CI tourne sans .env : la clé n'est jamais utilisée (provider mocké), mais
// getModel() exige sa présence — on la fixe ici pour un test hermétique.
process.env.DEEPSEEK_API_KEY = 'test-dummy-key'

const mockGenerateObject = generateObject as jest.Mock
const mockGenerateText = generateText as jest.Mock

afterEach(() => {
  jest.clearAllMocks()
})

/** Chaque test a son propre HTML : la clé de cache est le contenu réduit. */
const rentalHtml = (marker: string): string => `
  <html><body>
    <nav>menu de navigation ${marker}</nav>
    <main>
      <h1>Appartement 2 pièces ${marker}</h1>
      <div>1 200 € / mois, charges comprises</div>
      <div>45 m²</div>
      <p>Paris 11e, proche métro. Bel appartement lumineux.</p>
    </main>
    <script type="application/ld+json">{"@type":"Offer","price":1200}</script>
    <script>console.log("${marker}")</script>
  </body></html>
`

const extractedRental = (
  marker: string,
  over: Record<string, unknown> = {},
) => ({
  isRental: true,
  id: `id-${marker}`,
  title: `Appartement 2 pièces ${marker}`,
  cityLabel: 'paris 11e (75011)',
  description: `Bel appartement lumineux à Paris. ${marker}`,
  price: 1200,
  charges: 50,
  hasCharges: true,
  rooms: 2,
  surface: 45,
  dpe: 'D',
  furnished: false,
  renter: 'Particulier',
  yearBuilt: 1970,
  isHouse: false,
  address: '16 rue de la roquette',
  postalCode: '75011',
  stations: ['Voltaire'],
  ...over,
})

describe('extractAd', () => {
  it('returns a validated Ad for a rental page', async () => {
    mockGenerateObject.mockResolvedValue({ object: extractedRental('valid') })

    const ad = await extractAd(rentalHtml('valid'), 'leboncoin')

    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    // pas de retry interne du SDK : le seul retry est notre fallback
    expect(mockGenerateObject).toHaveBeenCalledWith(
      expect.objectContaining({ maxRetries: 0 }),
    )
    expect(ad).toMatchObject({
      id: 'id-valid',
      price: 1200,
      surface: 45,
      rooms: 2,
      furnished: false,
      dpe: 'd',
      cityLabel: 'paris 11e (75011)',
    })
    expect((ad as Ad).description).toContain('bel appartement lumineux')
    expect(ad?.stations).toEqual(['voltaire'])
    // le JSON-LD n'apparaît qu'une fois dans le prompt (pas de doublon TEXT)
    const prompt = mockGenerateObject.mock.calls[0][0].prompt as string
    expect(prompt.match(/JSON-LD:/g)).toHaveLength(1)
    expect(prompt).toContain('"@type":"Offer"')
  })

  it('accepts a rental page with no visible id (the caller sets body.id)', async () => {
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('sans-id', { id: null }),
    })

    const ad = await extractAd(rentalHtml('sans-id'), 'bienici')

    expect(ad).toMatchObject({ id: '', price: 1200, surface: 45 })
  })

  it('returns null for a non-rental page', async () => {
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('vente', { isRental: false }),
    })

    const ad = await extractAd(rentalHtml('vente'), 'leboncoin')

    expect(ad).toBeNull()
  })

  it('rejects a price outside 100-20000 and notifies Slack', async () => {
    const sendMessage = jest
      .spyOn(Slack.prototype, 'sendMessage')
      .mockResolvedValue(undefined)
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('prix-bas', { price: 50 }),
    })

    await expect(
      extractAd(rentalHtml('prix-bas'), 'pap'),
    ).rejects.toMatchObject({
      error: ERROR_CODE.Price,
      msg: expect.stringContaining('50'),
    })
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(sendMessage.mock.calls[0][0]).toBe('#errors')

    mockGenerateObject.mockResolvedValue({
      object: extractedRental('prix-haut', { price: 99999 }),
    })
    await expect(
      extractAd(rentalHtml('prix-haut'), 'pap'),
    ).rejects.toMatchObject({ error: ERROR_CODE.Price })
    expect(sendMessage).toHaveBeenCalledTimes(2)
  })

  it('rejects a non-positive price before cleanup and notifies Slack', async () => {
    const sendMessage = jest
      .spyOn(Slack.prototype, 'sendMessage')
      .mockResolvedValue(undefined)

    for (const price of [0, -50]) {
      mockGenerateObject.mockResolvedValue({
        object: extractedRental(`prix-${price}`, { price }),
      })

      await expect(
        extractAd(rentalHtml(`prix-${price}`), 'pap'),
      ).rejects.toMatchObject({
        error: ERROR_CODE.Price,
        msg: expect.stringContaining(String(price)),
      })
    }
    expect(sendMessage).toHaveBeenCalledTimes(2)
  })

  it('rejects a non-positive surface before cleanup and notifies Slack', async () => {
    const sendMessage = jest
      .spyOn(Slack.prototype, 'sendMessage')
      .mockResolvedValue(undefined)

    for (const surface of [0, -10]) {
      mockGenerateObject.mockResolvedValue({
        object: extractedRental(`surface-${surface}`, { surface }),
      })

      await expect(
        extractAd(rentalHtml(`surface-${surface}`), 'seloger'),
      ).rejects.toMatchObject({
        error: ERROR_CODE.Surface,
        msg: expect.stringContaining(String(surface)),
      })
    }
    expect(sendMessage).toHaveBeenCalledTimes(2)
  })

  it('rejects a surface outside 5-500 m2 and notifies Slack', async () => {
    const sendMessage = jest
      .spyOn(Slack.prototype, 'sendMessage')
      .mockResolvedValue(undefined)
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('surface', { surface: 800 }),
    })

    await expect(
      extractAd(rentalHtml('surface'), 'seloger'),
    ).rejects.toMatchObject({
      error: ERROR_CODE.Surface,
      msg: expect.stringContaining('800'),
    })
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(sendMessage.mock.calls[0][0]).toBe('#errors')
  })

  it('retries once in JSON mode when the structured call fails, then succeeds', async () => {
    mockGenerateObject.mockRejectedValue(new Error('json mode kaput'))
    mockGenerateText.mockResolvedValue({
      text: JSON.stringify(extractedRental('retry-ok')),
    })

    const ad = await extractAd(rentalHtml('retry-ok'), 'orpi')

    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    expect(mockGenerateText).toHaveBeenCalledTimes(1)
    expect(ad).toMatchObject({ id: 'id-retry-ok', price: 1200 })
  })

  it('throws after the retry when the model keeps failing', async () => {
    mockGenerateObject.mockRejectedValue(new Error('down'))
    mockGenerateText.mockRejectedValue(new Error('still down'))

    await expect(
      extractAd(rentalHtml('retry-ko'), 'foncia'),
    ).rejects.toMatchObject({
      error: ERROR_CODE.Other,
      msg: expect.stringContaining('still down'),
    })
    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    expect(mockGenerateText).toHaveBeenCalledTimes(1)
  })

  it('serves a repeated page from the cache without calling the model again', async () => {
    mockGenerateObject.mockResolvedValue({ object: extractedRental('cache') })
    const html = rentalHtml('cache')

    const first = await extractAd(html, 'leboncoin')
    const second = await extractAd(html, 'leboncoin')

    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    expect(second).toEqual(first)
  })
})

describe('extractAd — parsing de la réponse texte du modèle (LPB-4)', () => {
  // Chaque cas passe par la seam extractAd : generateObject échoue, le
  // fallback generateText renvoie le texte du tableau.
  const modelTextCases: Array<{ name: string; text: string }> = [
    {
      name: 'JSON pur',
      text: JSON.stringify(extractedRental('txt-plain')),
    },
    {
      name: 'JSON en fence ```json',
      text:
        '```json\n' +
        JSON.stringify(extractedRental('txt-fenced'), null, 2) +
        '\n```',
    },
    {
      name: 'JSON en fence ``` sans langage',
      text:
        '```\n' +
        JSON.stringify(extractedRental('txt-fence-no-lang')) +
        '\n```',
    },
    {
      name: 'texte avant et après la fence',
      text:
        'Voici l objet extrait :\n```json\n' +
        JSON.stringify(extractedRental('txt-around'), null, 2) +
        '\n```\nFin de la réponse.',
    },
  ]

  it.each(modelTextCases)(
    'accepte la réponse du fallback : $name',
    async ({ name, text }) => {
      const marker = name
      mockGenerateObject.mockRejectedValue(new Error('json mode kaput'))
      mockGenerateText.mockResolvedValue({ text })

      const ad = await extractAd(rentalHtml(`lpb4-${marker}`), 'leboncoin')

      expect(mockGenerateObject).toHaveBeenCalledTimes(1)
      expect(mockGenerateText).toHaveBeenCalledTimes(1)
      expect(ad).toMatchObject({ price: 1200, surface: 45, rooms: 2 })
      expect(ad?.description).toContain('bel appartement lumineux')
    },
  )

  const invalidTextCases: Array<{ name: string; text: string }> = [
    { name: 'JSON invalide', text: '{ "isRental": true, oops }' },
    { name: 'texte vide', text: '' },
    { name: 'pas d objet JSON', text: 'pas de JSON ici' },
  ]

  it.each(invalidTextCases)(
    'échoue proprement (ERROR_CODE.Other) sur : $name',
    async ({ name, text }) => {
      mockGenerateObject.mockRejectedValue(new Error('json mode kaput'))
      mockGenerateText.mockResolvedValue({ text })

      await expect(
        extractAd(rentalHtml(`lpb4-ko-${name}`), 'leboncoin'),
      ).rejects.toMatchObject({ error: ERROR_CODE.Other })
      expect(mockGenerateText).toHaveBeenCalledTimes(1)
    },
  )

  it('réutilise le texte brut de l erreur (NoObjectGeneratedError.text) sans second appel au modèle', async () => {
    const prettyLog = jest.spyOn(PrettyLog, 'call').mockImplementation(() => {})
    // ai v7 : NoObjectGeneratedError porte le texte brut du modèle dans .text
    const rawText =
      '```json\n' +
      JSON.stringify(extractedRental('raw-rescue'), null, 2) +
      '\n```'
    mockGenerateObject.mockRejectedValue(
      Object.assign(new Error('could not parse the response'), {
        text: rawText,
        cause: new Error('Unexpected token `'),
      }),
    )

    const ad = await extractAd(rentalHtml('lpb4-raw-rescue'), 'leboncoin')

    expect(ad).toMatchObject({ id: 'id-raw-rescue', price: 1200, surface: 45 })
    // pas de second appel au modèle : le fallback generateText n'est pas lancé
    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    expect(mockGenerateText).not.toHaveBeenCalled()
    // l'échec est logué avec sa cause ET le texte brut
    expect(prettyLog).toHaveBeenCalledTimes(1)
    const logMsg = prettyLog.mock.calls[0][0] as string
    expect(logMsg).toContain('could not parse the response')
    expect(logMsg).toContain('Unexpected token `')
    expect(logMsg).toContain('```json')
    prettyLog.mockRestore()
  })

  it('passe au fallback generateText quand le texte brut de l erreur est inutilisable', async () => {
    mockGenerateObject.mockRejectedValue(
      Object.assign(new Error('could not parse the response'), {
        text: '```json\n{ "isRental": true, oops }\n```',
      }),
    )
    mockGenerateText.mockResolvedValue({
      text: JSON.stringify(extractedRental('raw-ko')),
    })

    const ad = await extractAd(rentalHtml('lpb4-raw-ko'), 'leboncoin')

    expect(ad).toMatchObject({ id: 'id-raw-ko', price: 1200 })
    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    expect(mockGenerateText).toHaveBeenCalledTimes(1)
  })
})
