// Fichier d'instrumentation Sentry : DOIT être importé en premier (avant
// express et tout autre module à tracer) depuis src/index.ts.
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
