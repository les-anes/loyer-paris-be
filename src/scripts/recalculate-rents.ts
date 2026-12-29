/* eslint-disable no-undef */
/* eslint-disable no-console */

import { AvailableMainCities, CITIES } from '@services/city-config/main-cities'
import type {
  RecalculationOptions,
  RecalculationStats,
} from '@services/db/recalculate-rents'

const USAGE = `
Recalcule maxPrice / isLegal des annonces en base avec le barème en vigueur
à l'année de l'annonce (createdAt).

Usage :
  npm run recalculate-rents -- [options]

Options :
  --apply                 écrire en base (par défaut : dry-run, aucune écriture)
  --main-city=<ville>     limiter à une main-city (ex : toulouse, paris…)
  --fake-only             limiter aux villes "fake" (observatoire)
  --since=YYYY-MM-DD      annonces créées à partir de cette date
  --until=YYYY-MM-DD      annonces créées jusqu'à cette date
  --limit=<n>             ne traiter que les n premières annonces (debug)
  --batch-size=<n>        taille des lots (défaut : 500)
  --examples=<n>          nombre d'exemples affichés (défaut : 20)
  --issues=<n>            nombre de détails des annonces non recalculées
                          (sans barème / hors période / invalides, défaut : 20)
  --help                  afficher cette aide
`

const fail = (message: string): never => {
  console.error(`❌ ${message}`)
  console.error(USAGE)
  process.exit(1)
}

const parseDate = (value: string, endOfDay = false): Date => {
  const date = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? `${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}Z`
      : value,
  )
  if (Number.isNaN(date.getTime())) fail(`Date invalide : ${value}`)
  return date
}

const parseArgs = (argv: string[]): RecalculationOptions | null => {
  const options: RecalculationOptions = {}

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      return null
    }
    if (arg === '--apply') {
      options.apply = true
      continue
    }
    if (arg === '--fake-only') {
      options.fakeOnly = true
      continue
    }

    const [key, rawValue] = arg.split('=')
    if (!rawValue) fail(`Option invalide : ${arg}`)

    switch (key) {
      case '--main-city':
      case '--city':
        if (!CITIES[rawValue as AvailableMainCities]) {
          fail(
            `main-city inconnue : ${rawValue} (connues : ${Object.keys(CITIES).join(', ')})`,
          )
        }
        options.mainCity = rawValue as AvailableMainCities
        break
      case '--since':
        options.since = parseDate(rawValue)
        break
      case '--until':
        options.until = parseDate(rawValue, true)
        break
      case '--limit':
      case '--batch-size':
      case '--examples':
      case '--issues': {
        const value = Number(rawValue)
        if (!Number.isInteger(value) || value <= 0) {
          fail(`${key} doit être un entier positif : ${rawValue}`)
        }
        if (key === '--limit') options.limit = value
        if (key === '--batch-size') options.batchSize = value
        if (key === '--examples') options.maxExamples = value
        if (key === '--issues') options.maxIssues = value
        break
      }
      default:
        fail(`Option inconnue : ${arg}`)
    }
  }

  return options
}

const printStats = (stats: RecalculationStats, apply: boolean) => {
  console.log('')
  console.log(`Annonces scannées : ${stats.scanned}`)
  console.log(`  modifiées    : ${stats.changed}`)
  console.log(`  inchangées   : ${stats.unchanged}`)
  console.log(`  sans barème  : ${stats.unmatched}`)
  console.log(`  hors période : ${stats.outOfPeriod}`)
  console.log(`  invalides    : ${stats.invalid}`)
  console.log(`  erreurs      : ${stats.errors}`)

  const cities = Object.entries(stats.changesByMainCity).sort(
    (a, b) => b[1] - a[1],
  )
  if (cities.length) {
    console.log('')
    console.log('Modifications par main-city :')
    for (const [city, count] of cities) {
      console.log(`  ${city} : ${count}`)
    }
  }

  if (stats.examples.length) {
    console.log('')
    console.log(`Exemples (${stats.examples.length}) :`)
    for (const example of stats.examples) {
      const date = example.createdAt?.toISOString().slice(0, 10) ?? '?'
      console.log(
        `  ${example.mainCity} ${example.district} (${example.website} ${example.id}, ${date}) : ` +
          `maxPrice ${example.before.maxPrice} → ${example.after.maxPrice}, ` +
          `isLegal ${example.before.isLegal} → ${example.after.isLegal}`,
      )
    }
  }

  if (stats.issues.length) {
    console.log('')
    console.log(`Annonces non recalculées (${stats.issues.length}) :`)
    for (const issue of stats.issues) {
      const date = issue.createdAt?.toISOString().slice(0, 10) ?? '?'
      const status =
        issue.status === 'invalid'
          ? `invalide (${issue.reason ?? '?'})`
          : issue.status === 'unmatched'
            ? 'sans barème'
            : 'hors période'
      const house = issue.isHouse ? ', maison' : ''
      console.log(
        `  ${status} ${issue.mainCity} ${issue.district} (${issue.website} ${issue.id}, ${date}${house})`,
      )
    }
  }

  console.log('')
  console.log(
    apply
      ? '✅ Écritures appliquées en base.'
      : '🔎 DRY-RUN terminé, aucune écriture. Relance avec --apply pour mettre à jour la base.',
  )
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!options) return

  // Imports différés : `--help` / erreur d'argument ne doit pas ouvrir de
  // connexion Mongo (le chargement de @db/db se connecte).
  // Mode CLI : pas de logs de commandes (dev) ni de création d'index.
  process.env.CURRENT_ENV = 'cli'
  const [{ recalculateRents }, { closeAllConnections }] = await Promise.all([
    import('@services/db/recalculate-rents'),
    import('@db/db'),
  ])

  try {
    console.log(
      `Recalcul des annonces (${options.apply ? 'APPLY' : 'DRY-RUN'})` +
        `${options.mainCity ? ` — main-city=${options.mainCity}` : ''}` +
        `${options.fakeOnly ? ' — fake-only' : ''}`,
    )

    const errors: string[] = []
    const stats = await recalculateRents({
      ...options,
      onBatch: (current) => {
        console.log(`  … ${current.scanned} annonces traitées`)
      },
      onError: (doc, error) => {
        if (errors.length >= 10) return
        errors.push(
          `  ${doc.mainCity} ${doc.district} (${doc.website} ${doc.id}) : ${(error as Error)?.message ?? String(error)}`,
        )
      },
    })

    if (errors.length) {
      console.log('')
      console.log('Erreurs (10 premières) :')
      for (const line of errors) console.log(line)
    }

    printStats(stats, !!options.apply)
  } finally {
    await closeAllConnections()
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
