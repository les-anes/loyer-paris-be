import { createHash } from 'crypto'
import { Context, Duration, Effect, Layer, Schedule, Schema } from 'effect'
import { JSDOM } from 'jsdom'
import type { Ad } from '@interfaces/ad'
import { ERROR_CODE } from '@services/api/errors'
import { virtualConsole } from '@services/helpers/jsdome'
import { PrettyLog } from '@services/helpers/pretty-log'
import * as cleanup from '@services/helpers/cleanup'
import type { WebsiteType } from '@services/websites/website'
import { Slack } from '@messenger/slack'

/**
 * LPB-11 — extractAd devient un service Effect `Extractor` (Layer) :
 * l'appel au modèle est derrière le service, l'erreur est typée
 * (`ExtractionFailed`), et le retry est un `Schedule` borné avec backoff
 * appliqué UNIQUEMENT à l'appel brut au modèle (idempotent : extraction
 * read-only + cache LRU, aucune persistance ; les guardrails Slack et le
 * décodage schéma restent hors de la région retentée).
 *
 * LPB-2 — couture d'extraction LLM.
 *
 * extract(html, platform) : HTML rendu -> Ad valide (ou null si la page
 * n'est pas une annonce de location), ou ExtractionFailed. Un seul schéma
 * Effect `ExtractedAd` remplace les interfaces *Mapping par site ; les
 * valeurs passent quand même par les helpers cleanup.* existants. Voir
 * docs/adr/0001-extractad-llm-extraction-seam.md.
 */

/** Erreur typée du seam d'extraction. `code` = ERROR_CODE historique. */
export class ExtractionFailed extends Schema.TaggedError<ExtractionFailed>()(
  'ExtractionFailed',
  {
    code: Schema.String,
    msg: Schema.String,
    /** false = échec déterministe (ex: clé API manquante) : jamais retenté. */
    retryable: Schema.Boolean,
  },
) {}

export const ExtractedAd = Schema.Struct({
  isRental: Schema.Boolean.pipe(
    Schema.annotate({
      description:
        'true si la page est une annonce de location immobiliere (false pour une vente, une page d accueil, etc.)',
    }),
  ),
  id: Schema.NullOr(Schema.String).pipe(
    Schema.annotate({
      description: "Identifiant de l'annonce, si visible",
    }),
  ),
  title: Schema.NullOr(Schema.String).pipe(
    Schema.annotate({
      description: "Titre de l'annonce",
    }),
  ),
  cityLabel: Schema.NullOr(Schema.String).pipe(
    Schema.annotate({
      description: 'Ville et arrondissement, ex: "paris 5e (75005)"',
    }),
  ),
  description: Schema.NullOr(Schema.String).pipe(
    Schema.annotate({
      description: "Description complete de l'annonce",
    }),
  ),
  price: Schema.NullOr(Schema.Finite).pipe(
    Schema.annotate({
      description:
        'Prix mensuel affiche en euros, tel quel (charges comprises ou non selon hasCharges)',
    }),
  ),
  charges: Schema.NullOr(Schema.Finite).pipe(
    Schema.annotate({
      description: 'Montant des charges en euros, null si non precise',
    }),
  ),
  hasCharges: Schema.NullOr(Schema.Boolean).pipe(
    Schema.annotate({
      description: 'true si les charges sont comprises dans le prix affiche',
    }),
  ),
  rooms: Schema.NullOr(Schema.Finite).pipe(
    Schema.annotate({
      description: 'Nombre de pieces',
    }),
  ),
  surface: Schema.NullOr(Schema.Finite).pipe(
    Schema.annotate({
      description: 'Surface en m2',
    }),
  ),
  dpe: Schema.NullOr(Schema.String).pipe(
    Schema.annotate({
      description: 'Classe energetique DPE, lettre A a G',
    }),
  ),
  furnished: Schema.NullOr(Schema.Boolean).pipe(
    Schema.annotate({
      description: 'Logement meuble ou non',
    }),
  ),
  renter: Schema.NullOr(Schema.String).pipe(
    Schema.annotate({
      description: 'Type d annonceur, ex: "Particulier", "Agence"',
    }),
  ),
  yearBuilt: Schema.NullOr(Schema.Finite).pipe(
    Schema.annotate({
      description: 'Annee de construction du batiment',
    }),
  ),
  isHouse: Schema.NullOr(Schema.Boolean).pipe(
    Schema.annotate({
      description: 'true si c est une maison',
    }),
  ),
  address: Schema.NullOr(Schema.String).pipe(
    Schema.annotate({
      description: 'Adresse postale si precisee',
    }),
  ),
  postalCode: Schema.NullOr(Schema.String).pipe(
    Schema.annotate({
      description: 'Code postal, ex: "75011"',
    }),
  ),
  stations: Schema.NullOr(Schema.Array(Schema.String)).pipe(
    Schema.annotate({
      description: 'Stations de metro proches mentionnees, ex: ["Voltaire"]',
    }),
  ),
})
export type ExtractedAd = Schema.Schema.Type<typeof ExtractedAd>

/**
 * ai v7 accepte tout Standard Schema V1 comme `schema` de `generateObject`
 * (vérifié à la compilation : `asSchema` -> `standardSchema` dans
 * @ai-sdk/provider-utils). Le endpoint chat de DeepSeek n'a PAS de
 * json_schema natif (`structuredOutput.jsonSchema: false`) : il injecte le
 * schéma JSON dans le prompt, donc le convertisseur `~standard.jsonSchema`
 * fourni par `Schema.toStandardJSONSchemaV1` est requis. Zod est donc
 * remplacé par Effect Schema sans perte. Les champs numériques utilisent
 * `Schema.Finite` (et non `Schema.Number`) : le JSON Schema émis est
 * `anyOf [number, null]`, alors que `Schema.Number` y ajouterait les
 * chaînes "Infinity"/"-Infinity"/"NaN" que le validateur rejette ensuite.
 */
const ExtractedAdStandard = Schema.toStandardJSONSchemaV1(
  Schema.toStandardSchemaV1(ExtractedAd),
)

const MODEL_ID = process.env.DEEPSEEK_MODEL ?? 'deepseek-flash'
const TIMEOUT_MS = 20_000
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const CACHE_MAX_ENTRIES = 500

const PRICE_MIN = 100
const PRICE_MAX = 20_000
const SURFACE_MIN = 5
const SURFACE_MAX = 500
// ~8k tokens * ~4 caracteres/token, vu un cas à 20k tokens dans le spike LPB-1.
const MAX_REDUCED_CHARS = 32_000

/** Petits LRU en mémoire : clé -> valeur, TTL 24h, éviction du plus ancien. */
class LruCache<K, V> {
  private map = new Map<K, { value: V; expiresAt: number }>()

  constructor(
    private maxSize: number,
    private ttlMs: number,
  ) {}

  get(key: K): V | undefined {
    const entry = this.map.get(key)
    if (!entry) return undefined
    if (entry.expiresAt <= Date.now()) {
      this.map.delete(key)
      return undefined
    }
    // rafraîchit la récence
    this.map.delete(key)
    this.map.set(key, entry)
    return entry.value
  }

  set(key: K, value: V): void {
    if (this.map.has(key)) this.map.delete(key)
    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs })
    while (this.map.size > this.maxSize) {
      const oldest = this.map.keys().next().value
      this.map.delete(oldest)
    }
  }
}

const extractCache = new LruCache<string, Ad | null>(
  CACHE_MAX_ENTRIES,
  CACHE_TTL_MS,
)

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
function reduceHtml(html: string, platform: WebsiteType): string {
  const { document } = new JSDOM(html, {
    virtualConsole: virtualConsole(),
  }).window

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
  // seconde fois sous TEXT.
  document
    .querySelectorAll('script, style, nav, footer, header, noscript, iframe')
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

/** Cap ~8k tokens (le spike LPB-1 a vu un cas à 20k) : 1 token ~ 4 caracteres. */
function capReduced(reduced: string): string {
  return reduced.slice(0, MAX_REDUCED_CHARS)
}

const promptFor = (
  platform: WebsiteType,
): string => `Tu es un extracteur de donnees pour des annonces immobilieres francaises publiees sur ${platform}.
A partir du contenu reduit d une page d annonce ci-dessous, extrais l objet annonce.
Rules:
- isRental = true UNIQUEMENT si la page est une annonce de location immobiliere (pas une vente, pas une page d accueil ou de recherche).
- price = prix mensuel AFFICHE en euros, tel quel, charges comprises ou non (le pipeline helpers/charges.ts soustrait ensuite les charges : ne deduis rien toi-meme) (nombre, sans "€" ni espaces).
- charges = montant des charges si un montant est donne, sinon null.
- hasCharges = true si le prix affiche inclut DEJA les charges ("charges comprises"), sinon false.
- rooms = nombre de pieces (nombre entier).
- surface = surface en m2 (nombre).
- dpe = lettre de la classe energetique (A-G).
- furnished = true si "meuble", false si "non meuble".
- renter = type d annonceur ("Particulier", "Agence", ...).
- yearBuilt = annee de construction si mentionnee, sinon null.
- isHouse = true si c est une maison, false si c est un appartement.
- id = identifiant de l annonce UNIQUEMENT s il est visible dans l URL ou les donnees structurees de la page, sinon null. Ne l invente jamais (l id faisant foi vient du body de la requete, pose par l appelant).
- Ne invente rien : null quand l info est absente.

CONTENU:
`

// LPB-1 : deepseek-flash est un modèle V4, le thinking est actif par défaut ;
// thinking désactivé = latence médiane 1592ms au lieu de 8864ms.
const providerOptions = {
  deepseek: { thinking: { type: 'disabled' as const } },
}

// `ai` et `@ai-sdk/deepseek` sont des paquets ESM-only : importés
// dynamiquement, leur chargement ne casse pas les suites de tests qui
// importent ce module transitivement (via Website) sans l'appeler.
async function getModel() {
  const apiKey = process.env.DEEPSEEK_API_KEY
  if (!apiKey) {
    // Fail-fast déterministe : jamais retenté (retryable: false).
    throw new ExtractionFailed({
      code: ERROR_CODE.Other,
      msg: 'extractAd: DEEPSEEK_API_KEY manquante',
      retryable: false,
    })
  }
  const { createDeepSeek } = await import('@ai-sdk/deepseek')
  return createDeepSeek({ apiKey })(MODEL_ID)
}

/**
 * LPB-4 : point unique d'extraction de l'objet JSON depuis le texte du
 * modèle. Le modèle entoure parfois sa réponse d'une fence markdown
 * (```json ... ``` ou ``` ... ```) ou de texte libre : on strip la fence,
 * puis on prend le premier objet {...} équilibré (les accolades à
 * l'intérieur des chaînes de caractères sont ignorées). Si rien n'est
 * trouvé, on renvoie le texte nettoyé tel quel : JSON.parse lèvera alors
 * une erreur propre, propagée comme ExtractionFailed.
 */
function extractJsonObject(text: string): string {
  const fenced = text.match(/```(?:json)?[^\S\n]*\n?([\s\S]*?)```/i)
  const candidate = (fenced ? fenced[1] : text).trim()

  const start = candidate.indexOf('{')
  if (start === -1) return candidate

  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < candidate.length; i++) {
    const ch = candidate[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') inString = true
    else if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return candidate.slice(start, i + 1)
    }
  }
  return candidate
}

/**
 * LPB-1 : generateObject sur le endpoint chat répond en JSON mode (schéma dans
 * le system prompt + validation Standard Schema côté client, via
 * ExtractedAdStandard). Si l appel échoue, on retente d abord sur le texte
 * brut de l erreur (NoObjectGeneratedError.text) via extractJsonObject, puis
 * un unique retry en JSON mode texte (generateText + extraction JSON).
 * Retourne l'objet BRUT : le décodage Effect Schema est fait par l'appelant.
 */
async function callModelRaw(
  reduced: string,
  platform: WebsiteType,
): Promise<unknown> {
  const { generateObject, generateText } = await import('ai')
  const model = await getModel()
  try {
    const result = await generateObject({
      model,
      schema: ExtractedAdStandard,
      prompt: promptFor(platform) + capReduced(reduced),
      abortSignal: AbortSignal.timeout(TIMEOUT_MS),
      // 1 seul retry géré ici (le fallback generateText) : pas de retry SDK.
      maxRetries: 0,
      providerOptions,
    })
    return result.object
  } catch (err) {
    // LPB-4 : l'échec de generateObject n'est pas masqué — il est logué avec
    // sa cause et le texte brut du modèle (NoObjectGeneratedError.text en
    // ai v7) avant toute tentative de repli.
    const cause = (err as { cause?: unknown })?.cause
    const rawText = (err as { text?: unknown })?.text
    PrettyLog.call(
      `extractAd: generateObject a échoué pour ${platform}: ${(err as Error)?.message ?? err}` +
        (cause ? ` (cause: ${String(cause)})` : '') +
        (typeof rawText === 'string'
          ? ` (texte brut: ${rawText.slice(0, 500)})`
          : ''),
      'yellow',
    )
    // LPB-4 : si le modèle a répondu mais generateObject n'a pas pu parser le
    // texte (safeParseJSON ne strip pas les fences markdown), on retente via
    // le même point unique extractJsonObject — sans second appel au modèle.
    if (typeof rawText === 'string' && rawText.includes('{')) {
      try {
        return JSON.parse(extractJsonObject(rawText))
      } catch {
        // texte brut inutilisable : on passe au fallback generateText
      }
    }
    const result = await generateText({
      model,
      prompt:
        promptFor(platform) +
        '\nReponds UNIQUEMENT avec un objet JSON valide conforme au schema, sans texte autour.\n\n' +
        capReduced(reduced),
      abortSignal: AbortSignal.timeout(TIMEOUT_MS),
      maxRetries: 0,
      providerOptions,
    })
    return JSON.parse(extractJsonObject(result.text))
  }
}

/** Appel au modèle en Effect (objet brut) : région retentée par extractEffect. */
const callModelRawEffect = (
  reduced: string,
  platform: WebsiteType,
): Effect.Effect<unknown, ExtractionFailed> =>
  Effect.tryPromise({
    try: () => callModelRaw(reduced, platform),
    catch: (err) =>
      // Une ExtractionFailed déjà typée (ex: clé API manquante) passe telle quelle.
      err instanceof ExtractionFailed
        ? err
        : new ExtractionFailed({
            code: ERROR_CODE.Other,
            msg: `extractAd: échec du modèle pour ${platform}: ${(err as Error)?.message ?? err}`,
            retryable: true,
          }),
  })

/** Décodage schéma de la réponse du modèle — HORS région retentée (F2). */
const decodeExtracted = (
  raw: unknown,
  platform: WebsiteType,
): Effect.Effect<ExtractedAd, ExtractionFailed> =>
  Schema.decodeUnknownEffect(ExtractedAd)(raw).pipe(
    Effect.mapError(
      (e) =>
        new ExtractionFailed({
          code: ERROR_CODE.Other,
          msg: `extractAd: réponse du modèle non conforme au schéma pour ${platform}: ${e.message}`,
          retryable: false,
        }),
    ),
  )

const notifyGuardrail = (platform: WebsiteType, msg: string) =>
  Effect.promise(() =>
    new Slack().sendMessage('#errors', `[extractAd][${platform}] ${msg}`),
  )

/** ExtractedAd -> Ad, en passant les valeurs par les helpers cleanup.*. */
const toAd = (
  extracted: ExtractedAd,
  platform: WebsiteType,
): Effect.Effect<Ad | null, ExtractionFailed> =>
  Effect.gen(function* () {
    if (!extracted.isRental) return null

    // L'id n'est pas exigé ici : il n'est fiable que s'il est visible dans la
    // page, et l'id faisant foi est posé par l'appelant depuis le body de la
    // requête (LPB-3, comme le faisait déjà this.body.id dans les sites).
    if (
      !extracted.description ||
      extracted.price == null ||
      extracted.surface == null
    ) {
      return yield* new ExtractionFailed({
        code: ERROR_CODE.Minimal,
        msg: `extractAd: données minimales manquantes pour ${platform}`,
        retryable: false,
      })
    }

    // LPB-2 F6 : prix/surface non positifs rejetés AVANT cleanup (un 0 ou un
    // négatif n'est jamais un prix/surface valide, quel que soit le parsing).
    if (extracted.price <= 0) {
      const msg = `prix non positif: ${extracted.price}`
      yield* notifyGuardrail(platform, msg)
      return yield* new ExtractionFailed({
        code: ERROR_CODE.Price,
        msg: `extractAd: ${msg}`,
        retryable: false,
      })
    }
    if (extracted.surface <= 0) {
      const msg = `surface non positive: ${extracted.surface}`
      yield* notifyGuardrail(platform, msg)
      return yield* new ExtractionFailed({
        code: ERROR_CODE.Surface,
        msg: `extractAd: ${msg}`,
        retryable: false,
      })
    }

    const price = cleanup.price(String(extracted.price))
    const surface = cleanup.number(String(extracted.surface))

    if (price < PRICE_MIN || price > PRICE_MAX) {
      const msg = `prix hors bornes [${PRICE_MIN}-${PRICE_MAX}]: ${price}`
      yield* notifyGuardrail(platform, msg)
      return yield* new ExtractionFailed({
        code: ERROR_CODE.Price,
        msg: `extractAd: ${msg}`,
        retryable: false,
      })
    }
    if (surface < SURFACE_MIN || surface > SURFACE_MAX) {
      const msg = `surface hors bornes [${SURFACE_MIN}-${SURFACE_MAX}] m2: ${surface}`
      yield* notifyGuardrail(platform, msg)
      return yield* new ExtractionFailed({
        code: ERROR_CODE.Surface,
        msg: `extractAd: ${msg}`,
        retryable: false,
      })
    }

    return {
      // vide si absent de la page : l'appelant écrase avec body.id.
      id: String(extracted.id ?? ''),
      title: extracted.title ? cleanup.string(extracted.title) : undefined,
      cityLabel: extracted.cityLabel
        ? cleanup.string(extracted.cityLabel)
        : undefined,
      description: cleanup.string(extracted.description),
      price,
      surface,
      charges:
        extracted.charges != null
          ? cleanup.number(String(extracted.charges))
          : undefined,
      hasCharges: extracted.hasCharges ?? undefined,
      rooms:
        extracted.rooms != null
          ? cleanup.number(String(extracted.rooms))
          : undefined,
      dpe: extracted.dpe ? cleanup.string(extracted.dpe) : null,
      furnished: extracted.furnished ?? undefined,
      renter: extracted.renter ? cleanup.string(extracted.renter) : undefined,
      yearBuilt: extracted.yearBuilt ?? undefined,
      isHouse: extracted.isHouse ?? undefined,
      address: extracted.address
        ? cleanup.string(extracted.address)
        : undefined,
      postalCode: extracted.postalCode
        ? cleanup.string(extracted.postalCode)
        : undefined,
      stations: extracted.stations?.map((s) => cleanup.string(s)),
    }
  })

function extractEffect(
  html: string,
  platform: WebsiteType,
): Effect.Effect<Ad | null, ExtractionFailed> {
  return Effect.gen(function* () {
    const reduced = reduceHtml(html, platform)
    // Clé de cache sur le réduit NON tronqué : deux pages partageant leurs
    // 32k premiers caractères ne doivent pas partager une entrée de cache.
    const key = createHash('sha256').update(reduced).digest('hex')

    // get() renvoie undefined seulement si la clé est absente : un null en
    // cache (page non locative) est bien renvoyé tel quel.
    const cached = extractCache.get(key)
    if (cached !== undefined) return cached

    // Retry borné UNIQUEMENT sur l'appel brut au modèle (idempotent :
    // lecture seule, résultat mis en cache LRU, aucune persistance ni
    // notification). 2 retries avec backoff exponentiel (1s, 2s) pour
    // absorber un 429 ; les échecs déterministes (retryable: false — clé
    // manquante, réponse non conforme au schéma) ne sont jamais retentés.
    // Plafond de latence : 3 tentatives x 20s de timeout + 3s de backoff = 63s.
    const raw = yield* callModelRawEffect(reduced, platform).pipe(
      Effect.retry({
        schedule: Schedule.recurs(2).pipe(
          Schedule.modifyDelay(({ output }) =>
            Effect.succeed(Duration.seconds(2 ** Number(output))),
          ),
        ),
        until: (e) => !e.retryable,
      }),
    )
    // Le décodage schéma et les guardrails (toAd + Slack) sont hors de la
    // région retentée : déterministes, jamais retentés.
    const extracted = yield* decodeExtracted(raw, platform)

    // toAd échoue sur guardrail : l'Ad invalide n'est jamais retourné
    // (donc jamais persisté) ni mis en cache.
    const ad = yield* toAd(extracted, platform)
    extractCache.set(key, ad)
    return ad
  })
}

/**
 * Service d'extraction LLM. `Extractor.live` embarque l'appel au modèle
 * (ai SDK + DeepSeek) ; les tests mockent le modèle (`vi.mock('ai')`,
 * `vi.mock('@ai-sdk/deepseek')`) et run via `Extractor.live`.
 */
export class Extractor extends Context.Service<
  Extractor,
  {
    readonly extract: (
      html: string,
      platform: WebsiteType,
    ) => Effect.Effect<Ad | null, ExtractionFailed>
  }
>()('Extractor') {
  static live = Layer.succeed(
    Extractor,
    Extractor.of({ extract: extractEffect }),
  )
}

/**
 * Pont legacy pour les appelants promise (Website.mapping) : passe par le
 * service Extractor (couche live) et re-lève l'erreur typée sous la forme
 * historique `{ error, msg }` (reconnue par ApiErrorsService et
 * core/errors.fromThrown).
 */
export const extractAd = (
  html: string,
  platform: WebsiteType,
): Promise<Ad | null> =>
  Effect.runPromise(
    Effect.gen(function* () {
      const extractor = yield* Extractor
      return yield* extractor.extract(html, platform)
    }).pipe(Effect.provide(Extractor.live)),
  ).then(
    (ad) => ad,
    (e: unknown) => {
      if (e instanceof ExtractionFailed) throw { error: e.code, msg: e.msg }
      throw e
    },
  )
