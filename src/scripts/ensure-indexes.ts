/* eslint-disable no-undef */
/* eslint-disable no-console */

async function main() {
  // Mode CLI : pas de logs de commandes Mongo, même si CURRENT_ENV=dev.
  process.env.CURRENT_ENV = 'cli'
  const { ensureIndexes, closeAllConnections } = await import('@db/db')

  try {
    await ensureIndexes()
    console.log('✅ Index MongoDB créés (ou déjà présents).')
  } finally {
    await closeAllConnections()
  }
}

main().catch((error) => {
  console.error(
    '❌ Création des index impossible :',
    (error as Error)?.message ?? error,
  )
  process.exitCode = 1
})
