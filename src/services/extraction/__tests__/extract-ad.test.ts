import type { Mock } from 'vitest'
import { Effect } from 'effect'
import { generateObject, generateText } from 'ai'
import { Ad } from '@interfaces/ad'
import { ERROR_CODE } from '@services/api/errors'
import { PrettyLog } from '@services/helpers/pretty-log'
import { Slack } from '@messenger/slack'
import type { WebsiteType } from '@services/websites/website'
import { Extractor, extractAd } from '../extract-ad'

vi.mock('ai', () => ({
  generateObject: vi.fn(),
  generateText: vi.fn(),
}))

// Package ESM-only : on ne construit jamais le vrai provider, le modèle est
// mocké. La clé est stubée (vi.stubEnv) : aucun vrai env requis.
vi.mock('@ai-sdk/deepseek', () => ({
  createDeepSeek: vi.fn(() => vi.fn()),
}))

const mockGenerateObject = generateObject as Mock
const mockGenerateText = generateText as Mock

beforeEach(() => {
  vi.stubEnv('DEEPSEEK_API_KEY', 'test-dummy-key')
})

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
})

/** Run le service Extractor (couche live, modèle mocké) en promise. */
const runExtract = (html: string, platform: WebsiteType): Promise<Ad | null> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const extractor = yield* Extractor
      return yield* extractor.extract(html, platform)
    }).pipe(Effect.provide(Extractor.live)),
  )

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

describe('Extractor.extract', () => {
  it('returns a validated Ad for a rental page', async () => {
    mockGenerateObject.mockResolvedValue({ object: extractedRental('valid') })

    const ad = await runExtract(rentalHtml('valid'), 'leboncoin')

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

  it('passe un schéma Standard Schema V1 (Effect) à generateObject', async () => {
    mockGenerateObject.mockResolvedValue({ object: extractedRental('std') })

    await runExtract(rentalHtml('std'), 'leboncoin')

    const schema = mockGenerateObject.mock.calls[0][0].schema as {
      '~standard': {
        version: number
        vendor: string
        validate: unknown
        jsonSchema?: { input: unknown }
      }
    }
    expect(schema['~standard'].version).toBe(1)
    expect(schema['~standard'].vendor).toBe('effect')
    expect(typeof schema['~standard'].validate).toBe('function')
    // convertisseur JSON Schema requis par le endpoint chat de DeepSeek
    expect(typeof schema['~standard'].jsonSchema?.input).toBe('function')
  })

  it("n'annonce aucun champ numérique comme chaîne (Schema.Finite, pas Number)", async () => {
    mockGenerateObject.mockResolvedValue({ object: extractedRental('finite') })

    await runExtract(rentalHtml('finite'), 'leboncoin')

    const schema = mockGenerateObject.mock.calls[0][0].schema as {
      '~standard': {
        jsonSchema: { input: (o: { target: string }) => unknown }
      }
    }
    const jsonSchema = schema['~standard'].jsonSchema.input({
      target: 'draft-07',
    })
    for (const field of ['price', 'charges', 'rooms', 'surface', 'yearBuilt']) {
      const anyOf = jsonSchema.properties[field].anyOf
      expect(anyOf).toEqual([{ type: 'number' }, { type: 'null' }])
      // pas de chaîne "NaN"/"Infinity" annoncée puis rejetée par le validateur
      expect(JSON.stringify(anyOf)).not.toContain('Infinity')
      expect(JSON.stringify(anyOf)).not.toContain('NaN')
    }
  })

  it('accepts a rental page with no visible id (the caller sets body.id)', async () => {
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('sans-id', { id: null }),
    })

    const ad = await runExtract(rentalHtml('sans-id'), 'bienici')

    expect(ad).toMatchObject({ id: '', price: 1200, surface: 45 })
  })

  it('returns null for a non-rental page', async () => {
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('vente', { isRental: false }),
    })

    const ad = await runExtract(rentalHtml('vente'), 'leboncoin')

    expect(ad).toBeNull()
  })

  it('rejects a price outside 100-20000 (ExtractionFailed) and notifies Slack', async () => {
    const sendMessage = vi
      .spyOn(Slack.prototype, 'sendMessage')
      .mockResolvedValue(undefined)
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('prix-bas', { price: 50 }),
    })

    await expect(
      runExtract(rentalHtml('prix-bas'), 'pap'),
    ).rejects.toMatchObject({
      _tag: 'ExtractionFailed',
      code: ERROR_CODE.Price,
      msg: expect.stringContaining('50'),
    })
    expect(sendMessage).toHaveBeenCalledTimes(1)
    expect(sendMessage.mock.calls[0][0]).toBe('#errors')

    mockGenerateObject.mockResolvedValue({
      object: extractedRental('prix-haut', { price: 99999 }),
    })
    await expect(
      runExtract(rentalHtml('prix-haut'), 'pap'),
    ).rejects.toMatchObject({
      _tag: 'ExtractionFailed',
      code: ERROR_CODE.Price,
    })
    expect(sendMessage).toHaveBeenCalledTimes(2)
  })

  it('rejects a non-positive price before cleanup and notifies Slack', async () => {
    const sendMessage = vi
      .spyOn(Slack.prototype, 'sendMessage')
      .mockResolvedValue(undefined)

    for (const price of [0, -50]) {
      mockGenerateObject.mockResolvedValue({
        object: extractedRental(`prix-${price}`, { price }),
      })

      await expect(
        runExtract(rentalHtml(`prix-${price}`), 'pap'),
      ).rejects.toMatchObject({
        _tag: 'ExtractionFailed',
        code: ERROR_CODE.Price,
        msg: expect.stringContaining(String(price)),
      })
    }
    expect(sendMessage).toHaveBeenCalledTimes(2)
  })

  it('rejects a non-positive surface before cleanup and notifies Slack', async () => {
    const sendMessage = vi
      .spyOn(Slack.prototype, 'sendMessage')
      .mockResolvedValue(undefined)

    for (const surface of [0, -10]) {
      mockGenerateObject.mockResolvedValue({
        object: extractedRental(`surface-${surface}`, { surface }),
      })

      await expect(
        runExtract(rentalHtml(`surface-${surface}`), 'seloger'),
      ).rejects.toMatchObject({
        _tag: 'ExtractionFailed',
        code: ERROR_CODE.Surface,
        msg: expect.stringContaining(String(surface)),
      })
    }
    expect(sendMessage).toHaveBeenCalledTimes(2)
  })

  it('rejects a surface outside 5-500 m2 and notifies Slack', async () => {
    const sendMessage = vi
      .spyOn(Slack.prototype, 'sendMessage')
      .mockResolvedValue(undefined)
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('surface', { surface: 800 }),
    })

    await expect(
      runExtract(rentalHtml('surface'), 'seloger'),
    ).rejects.toMatchObject({
      _tag: 'ExtractionFailed',
      code: ERROR_CODE.Surface,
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

    const ad = await runExtract(rentalHtml('retry-ok'), 'orpi')

    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    expect(mockGenerateText).toHaveBeenCalledTimes(1)
    expect(ad).toMatchObject({ id: 'id-retry-ok', price: 1200 })
  })

  it('fails after the bounded Schedule retry when the model keeps failing', async () => {
    mockGenerateObject.mockRejectedValue(new Error('down'))
    mockGenerateText.mockRejectedValue(new Error('still down'))

    await expect(
      runExtract(rentalHtml('retry-ko'), 'foncia'),
    ).rejects.toMatchObject({
      _tag: 'ExtractionFailed',
      code: ERROR_CODE.Other,
      msg: expect.stringContaining('still down'),
    })
    // 1 tentative + 2 retries du Schedule borné (backoff exponentiel 1s, 2s)
    expect(mockGenerateObject).toHaveBeenCalledTimes(3)
    expect(mockGenerateText).toHaveBeenCalledTimes(3)
  })

  it('does NOT retry a schema-invalid answer (décodage hors région retentée)', async () => {
    // isRental manquant : generateObject "réussit" mais le décodage échoue
    const { isRental: _omit, ...noIsRental } = extractedRental('schema-ko')
    mockGenerateObject.mockResolvedValue({ object: noIsRental })

    await expect(
      runExtract(rentalHtml('schema-ko'), 'foncia'),
    ).rejects.toMatchObject({
      _tag: 'ExtractionFailed',
      code: ERROR_CODE.Other,
      msg: expect.stringContaining('non conforme au schéma'),
    })
    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    expect(mockGenerateText).not.toHaveBeenCalled()
  })

  it('does NOT retry a missing DEEPSEEK_API_KEY (échec déterministe)', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', '')

    await expect(
      runExtract(rentalHtml('no-key'), 'foncia'),
    ).rejects.toMatchObject({
      _tag: 'ExtractionFailed',
      code: ERROR_CODE.Other,
      msg: 'extractAd: DEEPSEEK_API_KEY manquante',
    })
    // fail-fast dans getModel : aucun appel au modèle, aucune retentative
    expect(mockGenerateObject).not.toHaveBeenCalled()
    expect(mockGenerateText).not.toHaveBeenCalled()
  })

  it('succeeds on the last allowed retry (Schedule borné, appel idempotent)', async () => {
    mockGenerateObject.mockRejectedValue(new Error('down'))
    mockGenerateText
      .mockRejectedValueOnce(new Error('still down'))
      .mockRejectedValueOnce(new Error('still down'))
      .mockResolvedValueOnce({
        text: JSON.stringify(extractedRental('retry-last')),
      })

    const ad = await runExtract(rentalHtml('retry-last'), 'foncia')

    expect(ad).toMatchObject({ id: 'id-retry-last', price: 1200 })
    expect(mockGenerateObject).toHaveBeenCalledTimes(3)
    expect(mockGenerateText).toHaveBeenCalledTimes(3)
  })

  it('does NOT retry a guardrail failure (deterministic, hors Schedule)', async () => {
    const sendMessage = vi
      .spyOn(Slack.prototype, 'sendMessage')
      .mockResolvedValue(undefined)
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('garde-fou', { price: 50 }),
    })

    await expect(
      runExtract(rentalHtml('garde-fou'), 'pap'),
    ).rejects.toMatchObject({
      _tag: 'ExtractionFailed',
      code: ERROR_CODE.Price,
    })

    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    expect(mockGenerateText).not.toHaveBeenCalled()
    expect(sendMessage).toHaveBeenCalledTimes(1)
  })

  it('serves a repeated page from the cache without calling the model again', async () => {
    mockGenerateObject.mockResolvedValue({ object: extractedRental('cache') })
    const html = rentalHtml('cache')

    const first = await runExtract(html, 'leboncoin')
    const second = await runExtract(html, 'leboncoin')

    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    expect(second).toEqual(first)
  })
})

describe('Extractor.extract — parsing de la réponse texte du modèle (LPB-4)', () => {
  // Chaque cas passe par le service Extractor : generateObject échoue, le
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

      const ad = await runExtract(rentalHtml(`lpb4-${marker}`), 'leboncoin')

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
    'échoue proprement (ExtractionFailed) sur : $name',
    async ({ name, text }) => {
      mockGenerateObject.mockRejectedValue(new Error('json mode kaput'))
      mockGenerateText.mockResolvedValue({ text })

      await expect(
        runExtract(rentalHtml(`lpb4-ko-${name}`), 'leboncoin'),
      ).rejects.toMatchObject({
        _tag: 'ExtractionFailed',
        code: ERROR_CODE.Other,
      })
      // le Schedule a retenté 2 fois avant d'échouer
      expect(mockGenerateText).toHaveBeenCalledTimes(3)
    },
  )

  it('réutilise le texte brut de l erreur (NoObjectGeneratedError.text) sans second appel au modèle', async () => {
    const prettyLog = vi.spyOn(PrettyLog, 'call').mockImplementation(() => {})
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

    const ad = await runExtract(rentalHtml('lpb4-raw-rescue'), 'leboncoin')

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

    const ad = await runExtract(rentalHtml('lpb4-raw-ko'), 'leboncoin')

    expect(ad).toMatchObject({ id: 'id-raw-ko', price: 1200 })
    expect(mockGenerateObject).toHaveBeenCalledTimes(1)
    expect(mockGenerateText).toHaveBeenCalledTimes(1)
  })
})

describe('Extractor.extract — réduction __NEXT_DATA__ à pageProps.ad (LPB-5)', () => {
  // Fixture leboncoin-like construit à la main : un gros dictionnaire i18n
  // dans pageProps.messages + pageProps.ad. Le marqueur unique dans messages
  // sert à prouver que le contenu i18n n'atteint jamais le modèle.
  const leboncoinHtml = (marker: string): string => {
    const messages: Record<string, string> = {}
    for (let i = 0; i < 200; i++) {
      messages[`i18n.key.${i}.${marker}`] =
        `message de traduction ${i} ${marker} lorem ipsum dolor sit amet`
    }
    const nextData = {
      props: {
        pageProps: {
          messages,
          confidence: { level: 'high', score: 0.99 },
          libertyData: { tracking: { foo: marker } },
          ad: {
            id: 3300053897,
            subject: `Appartement 2 pièces ${marker}`,
            body: `Bel appartement lumineux, charges comprises. ${marker}`,
            price: [1103],
            attributes: {
              square: 26,
              rooms: 2,
              furnished: 1,
              energy_rate: 'd',
              charges_included: 1,
            },
            owner: { type: 'pro' },
            location: { zipcode: '75010' },
          },
        },
      },
    }
    return `
  <html><body>
    <main>
      <h1>Appartement 2 pièces ${marker}</h1>
      <div>1 103 € / mois, charges comprises</div>
      <div>26 m²</div>
    </main>
    <script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>
  </body></html>
`
  }

  const lastPrompt = (): string =>
    mockGenerateObject.mock.calls[mockGenerateObject.mock.calls.length - 1][0]
      .prompt as string

  it('envoie au modèle uniquement pageProps.ad, sans le dictionnaire messages', async () => {
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('lpb5-ad', {
        id: '3300053897',
        price: 1103,
        hasCharges: true,
        surface: 26,
        rooms: 2,
        furnished: true,
        dpe: 'd',
        renter: 'pro',
        postalCode: '75010',
      }),
    })
    const html = leboncoinHtml('lpb5-ad')

    const ad = await runExtract(html, 'leboncoin')

    const prompt = lastPrompt()
    // les champs de l'annonce sont présents dans l'entrée réduite
    expect(prompt).toContain('__NEXT_DATA__:')
    expect(prompt).toContain('3300053897')
    expect(prompt).toContain('1103')
    expect(prompt).toContain('"square":26')
    expect(prompt).toContain('"rooms":2')
    expect(prompt).toContain('"furnished":1')
    expect(prompt).toContain('"energy_rate":"d"')
    expect(prompt).toContain('"charges_included":1')
    expect(prompt).toContain('"type":"pro"')
    expect(prompt).toContain('"zipcode":"75010"')
    // aucun contenu du dictionnaire i18n ni des autres pageProps
    expect(prompt).not.toContain('i18n.key.')
    expect(prompt).not.toContain('confidence')
    expect(prompt).not.toContain('libertyData')
    expect(prompt).not.toContain('message de traduction')
    // l'entrée réduite est much smaller que le HTML brut
    expect(prompt.length).toBeLessThan(html.length / 4)
    // la sémantique charges comprises (1103) traverse la réduction intacte
    expect(ad).toMatchObject({
      id: '3300053897',
      price: 1103,
      hasCharges: true,
    })
  })

  it('garde le __NEXT_DATA__ brut quand pageProps.ad est absent', async () => {
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('lpb5-noad', { price: 1200 }),
    })
    const nextData = {
      props: { pageProps: { messages: { cle: 'VALEUR_MESSAGES_LPB5_NOAD' } } },
    }
    const html = `<html><body><main>texte ${'lpb5-noad'}</main>
      <script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>
    </body></html>`

    await runExtract(html, 'leboncoin')

    expect(lastPrompt()).toContain('VALEUR_MESSAGES_LPB5_NOAD')
  })

  it('garde le __NEXT_DATA__ brut quand le JSON est illisible', async () => {
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('lpb5-badjson', { price: 1200 }),
    })
    const html = `<html><body><main>texte lpb5-badjson</main>
      <script id="__NEXT_DATA__" type="application/json">{ "props": oops }</script>
    </body></html>`

    await runExtract(html, 'leboncoin')

    expect(lastPrompt()).toContain('{ "props": oops }')
  })

  it('garde le __NEXT_DATA__ complet (messages inclus) pour une plateforme non-leboncoin', async () => {
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('lpb5-autre', { price: 1200 }),
    })
    const html = leboncoinHtml('lpb5-autre')

    await runExtract(html, 'bienici')

    const prompt = lastPrompt()
    // plateforme non leboncoin : aucun trim, le dictionnaire i18n passe tel quel
    expect(prompt).toContain('i18n.key.')
    expect(prompt).toContain('message de traduction')
    expect(prompt).toContain('libertyData')
    expect(prompt).toContain('3300053897')
  })
})

describe('extractAd — pont legacy promise', () => {
  it('re-lève ExtractionFailed sous la forme historique { error, msg }', async () => {
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('legacy-ko', { price: 50 }),
    })

    await expect(
      extractAd(rentalHtml('legacy-ko'), 'pap'),
    ).rejects.toMatchObject({
      error: ERROR_CODE.Price,
      msg: expect.stringContaining('50'),
    })
  })

  it('retourne l Ad valide telle quelle', async () => {
    mockGenerateObject.mockResolvedValue({
      object: extractedRental('legacy-ok'),
    })

    const ad = await extractAd(rentalHtml('legacy-ok'), 'pap')

    expect(ad).toMatchObject({ id: 'id-legacy-ok', price: 1200, surface: 45 })
  })
})
