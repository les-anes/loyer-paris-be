/* eslint-disable no-console */
/**
 * LPB-1 spike — DeepSeek Flash structured output via `generateObject` (ai v7 + zod 4).
 *
 * Throwaway script, not wired into production. For each fixture payload under
 * src/services/websites/*\/__tests__\/*-payload.json it:
 *   1. decodes body.data (a JSON-encoded HTML string),
 *   2. reduces the HTML with jsdom (strip script/style/nav/footer, keep main
 *      text + JSON-LD + __NEXT_DATA__),
 *   3. extracts an ad object with generateObject on the direct DeepSeek API,
 *   4. records token usage, latency, and whether native structured output
 *      worked or a JSON-mode fallback was needed,
 *   5. diffs the extraction against the sibling *-expected.json when present.
 *
 * Run:  DEEPSEEK_API_KEY=... npx ts-node --transpile-only src/scripts/spike-deepseek-structured.ts
 */
import { createDeepSeek } from '@ai-sdk/deepseek'
import { generateObject, generateText } from 'ai'
import fs from 'fs'
import { JSDOM } from 'jsdom'
import path from 'path'
import { z } from 'zod'

const MODEL_ID = process.env.DEEPSEEK_MODEL ?? 'deepseek-flash'
// DEEPSEEK_ENDPOINT=responses uses the Responses API endpoint, which supports
// native json_schema structured outputs; the default chat endpoint only does
// JSON mode (schema injected into the system prompt).
const ENDPOINT: 'chat' | 'responses' =
  process.env.DEEPSEEK_ENDPOINT === 'responses' ? 'responses' : 'chat'
// deepseek-flash is a V4 model: the provider enables thinking by default.
// DEEPSEEK_THINKING=disabled maps to providerOptions.deepseek.thinking.type='disabled'.
const THINKING: 'default' | 'disabled' =
  process.env.DEEPSEEK_THINKING === 'disabled' ? 'disabled' : 'default'
const providerOptions =
  THINKING === 'disabled'
    ? { deepseek: { thinking: { type: 'disabled' as const } } }
    : undefined

const adSchema = z.object({
  id: z
    .string()
    .nullable()
    .describe('Identifiant de l annonce, si visible dans la page'),
  title: z.string().nullable().describe('Titre de l annonce'),
  cityLabel: z
    .string()
    .nullable()
    .describe('Ville et arrondissement, ex: "paris 5e (75005)"'),
  description: z
    .string()
    .nullable()
    .describe('Description complete de l annonce'),
  price: z.number().nullable().describe('Loyer mensuel en euros, hors charges'),
  charges: z
    .number()
    .nullable()
    .describe('Montant des charges en euros, null si non precise'),
  rooms: z.number().nullable().describe('Nombre de pieces'),
  surface: z.number().nullable().describe('Surface en m2'),
  dpe: z.string().nullable().describe('Classe energetique DPE, lettre A a G'),
  furnished: z.boolean().nullable().describe('Logement meuble ou non'),
  renter: z
    .string()
    .nullable()
    .describe('Type d annonceur, ex: "Particulier", "Agence"'),
  yearBuilt: z
    .number()
    .nullable()
    .describe('Annee de construction du batiment'),
})

type AdObject = z.infer<typeof adSchema>

interface FixtureReport {
  fixture: string
  site: string
  htmlBytes: number
  reducedChars: number
  mode: 'structured-output' | 'json-mode' | 'json-fallback' | 'error'
  warnings?: unknown
  error?: string
  latencyMs?: number
  usage?: {
    inputTokens?: number
    outputTokens?: number
    reasoningTokens?: number
    totalTokens?: number
  }
  extracted?: AdObject
  expected?: Record<string, unknown>
  fieldDiff?: Record<string, { expected: unknown; got: unknown }>
}

function listFixtures(): {
  site: string
  payloadPath: string
  expectedPath?: string
}[] {
  const root = path.resolve(import.meta.dirname, '..', 'services', 'websites')
  const out: { site: string; payloadPath: string; expectedPath?: string }[] = []
  for (const site of fs.readdirSync(root)) {
    const testDir = path.join(root, site, '__tests__')
    if (!fs.existsSync(testDir)) continue
    for (const f of fs.readdirSync(testDir)) {
      if (!f.endsWith('-payload.json')) continue
      const base = f.replace(/-payload\.json$/, '')
      const expectedPath = path.join(testDir, `${base}-expected.json`)
      out.push({
        site,
        payloadPath: path.join(testDir, f),
        expectedPath: fs.existsSync(expectedPath) ? expectedPath : undefined,
      })
    }
  }
  return out.sort((a, b) => a.payloadPath.localeCompare(b.payloadPath))
}

/** Decode body.data: the fixture file is a JSON-encoded HTML string. */
function decodePayload(raw: string): string {
  const once = JSON.parse(raw)
  const html = typeof once === 'string' ? once : JSON.stringify(once)
  // Some captures carry a stray leading quote before <body>/<html>.
  return html.replace(/^"+/, '')
}

/** Strip script/style/nav/footer, keep main text + JSON-LD + __NEXT_DATA__. */
function reduceHtml(html: string): string {
  const { document } = new JSDOM(html).window

  const jsonLd = [
    ...document.querySelectorAll('script[type="application/ld+json"]'),
  ]
    .map((s) => s.textContent ?? '')
    .filter(Boolean)
    .join('\n')
  const nextData =
    document.querySelector('script#__NEXT_DATA__')?.textContent?.trim() ?? ''

  document
    .querySelectorAll('script, style, nav, footer, header, noscript, iframe')
    .forEach((el) => {
      const isScript = el.tagName === 'SCRIPT'
      if (
        isScript &&
        (el.getAttribute('type') === 'application/ld+json' ||
          el.id === '__NEXT_DATA__')
      ) {
        return // keep structured data
      }
      el.remove()
    })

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

const PROMPT = `Tu es un extracteur de donnees pour des annonces immobilieres francaises.
A partir du contenu reduit d une page d annonce ci-dessous, extrais l objet annonce.
Rules:
- price = loyer mensuel en euros (nombre, sans "€" ni espaces).
- charges = montant des charges si un montant est donne, sinon null.
- rooms = nombre de pieces (nombre entier).
- surface = surface en m2 (nombre).
- dpe = lettre de la classe energetique (A-G), en minuscules si la page la donne en minuscules.
- furnished = true si "meuble", false si "non meuble".
- renter = type d annonceur ("Particulier", "Agence", ...).
- yearBuilt = annee de construction si mentionnee, sinon null.
- id = identifiant de l annonce si present dans les donnees structurees ou le texte, sinon null.
- Ne invente rien : null quand l info est absente.

CONTENU:
`

// ai v7 generateObject always sends responseFormat {type:'json', schema}.
// On the chat endpoint the DeepSeek provider answers with a compatibility
// warning (schema injected into the system prompt, wire format json_object);
// on the responses endpoint there is no warning and json_schema is used
// natively. The mode label is derived from the returned warnings.
function pickModel(deepseek: ReturnType<typeof createDeepSeek>) {
  return ENDPOINT === 'responses'
    ? deepseek.responses(MODEL_ID)
    : deepseek(MODEL_ID)
}

function usageOf(usage: {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  outputTokenDetails?: { reasoningTokens?: number }
}) {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    reasoningTokens: usage.outputTokenDetails?.reasoningTokens,
    totalTokens: usage.totalTokens,
  }
}

async function extractJsonMode(
  deepseek: ReturnType<typeof createDeepSeek>,
  input: string,
) {
  const start = Date.now()
  const result = await generateObject({
    model: pickModel(deepseek),
    schema: adSchema,
    prompt: PROMPT + input,
    providerOptions,
  })
  const warnings = (result as { warnings?: unknown }).warnings
  const jsonCompatWarning = Array.isArray(warnings)
    ? warnings.some(
        (w) =>
          typeof w === 'object' &&
          w !== null &&
          (w as { feature?: string }).feature === 'responseFormat JSON schema',
      )
    : false
  return {
    object: result.object as AdObject,
    usage: usageOf(result.usage),
    warnings,
    mode: (jsonCompatWarning ? 'json-mode' : 'structured-output') as
      | 'json-mode'
      | 'structured-output',
    latencyMs: Date.now() - start,
  }
}

async function extractJsonFallback(
  deepseek: ReturnType<typeof createDeepSeek>,
  input: string,
) {
  const start = Date.now()
  const result = await generateText({
    model: pickModel(deepseek),
    prompt:
      PROMPT +
      '\nReponds UNIQUEMENT avec un objet JSON valide conforme au schema (cles: id, title, cityLabel, description, price, charges, rooms, surface, dpe, furnished, renter, yearBuilt), sans texte autour.\n\n' +
      input,
    providerOptions,
  })
  const parsed = adSchema.parse(JSON.parse(result.text))
  return {
    object: parsed,
    usage: usageOf(result.usage),
    latencyMs: Date.now() - start,
  }
}

function diffFields(extracted: AdObject, expected: Record<string, unknown>) {
  const diff: FixtureReport['fieldDiff'] = {}
  for (const key of Object.keys(adSchema.shape)) {
    if (!(key in expected)) continue
    const got = extracted[key as keyof AdObject]
    const want = expected[key]
    if (JSON.stringify(got) !== JSON.stringify(want ?? null)) {
      diff[key] = { expected: want, got }
    }
  }
  return diff
}

async function main() {
  if (!process.env.DEEPSEEK_API_KEY) {
    console.error('Missing DEEPSEEK_API_KEY env var')
    process.exit(2)
  }
  const deepseek = createDeepSeek({ apiKey: process.env.DEEPSEEK_API_KEY })

  const reports: FixtureReport[] = []
  for (const { site, payloadPath, expectedPath } of listFixtures()) {
    const name = path.relative(process.cwd(), payloadPath)
    const raw = fs.readFileSync(payloadPath, 'utf8')
    const html = decodePayload(raw)
    const reduced = reduceHtml(html)

    const report: FixtureReport = {
      fixture: name,
      site,
      htmlBytes: Buffer.byteLength(html),
      reducedChars: reduced.length,
      mode: 'error',
    }

    try {
      const res = await extractJsonMode(deepseek, reduced)
      report.mode = res.mode
      report.warnings = res.warnings
      report.latencyMs = res.latencyMs
      report.usage = res.usage
      report.extracted = res.object
    } catch (err) {
      try {
        const fb = await extractJsonFallback(deepseek, reduced)
        report.mode = 'json-fallback'
        report.error = `generateObject failed: ${(err as Error).message}; fallback ok`
        report.latencyMs = fb.latencyMs
        report.usage = fb.usage
        report.extracted = fb.object
      } catch (err2) {
        report.error = `generateObject: ${(err as Error).message} | fallback: ${(err2 as Error).message}`
      }
    }

    if (expectedPath && report.extracted) {
      report.expected = JSON.parse(fs.readFileSync(expectedPath, 'utf8'))
      report.fieldDiff = diffFields(report.extracted, report.expected)
    }

    reports.push(report)
    console.log(
      JSON.stringify({
        fixture: report.fixture,
        mode: report.mode,
        latencyMs: report.latencyMs,
        tokens: report.usage,
        reducedChars: report.reducedChars,
        diffKeys: report.fieldDiff ? Object.keys(report.fieldDiff) : [],
        error: report.error,
      }),
    )
  }

  const outPath = path.resolve(
    import.meta.dirname,
    '..',
    '..',
    '.docket',
    `deepseek-spike-report-${ENDPOINT}-${THINKING}.json`,
  )
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      { model: MODEL_ID, endpoint: ENDPOINT, thinking: THINKING, reports },
      null,
      2,
    ),
  )
  console.log(
    `\nFull report written to ${path.relative(process.cwd(), outPath)}`,
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
