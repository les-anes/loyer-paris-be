// Fichier d'instrumentation Sentry : préchargé via `--import` avant
// l'application (voir scripts dev/prod dans package.json) pour que
// Sentry.init s'exécute AVANT le chargement d'express/mongoose — dans un
// bundle ESM, les imports sont évalués avant toute initialisation en ligne.
// Depuis @sentry/node v8 (API v10+ native OpenTelemetry), les intégrations
// HTTP et Express sont activées par défaut ; plus besoin de
// Sentry.Integrations.* ni de Sentry.Handlers.*.
import * as Sentry from '@sentry/node'

Sentry.init({
  dsn: process.env.SENTRY_DSN,
  environment: process.env.CURRENT_ENV === 'prod' ? 'production' : 'local',
  // Performance Monitoring
  tracesSampleRate: 1.0, // Capture 100% of the transactions
  // Profiling : depuis v8, `profilesSampleRate` est remplacé par
  // `profileSessionSampleRate` + `profileLifecycle: 'trace'` (échantillonné
  // relativement à tracesSampleRate, comme avant).
  profileSessionSampleRate: 1.0,
  profileLifecycle: 'trace',
})
