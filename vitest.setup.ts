// Remplace dotenv/config : charge .env s'il existe (secrets E2E), sans l'exiger.
try {
  process.loadEnvFile('.env')
} catch {
  /* pas de .env : CI */
}
process.env.CURRENT_ENV = 'test'
process.env.MONGODB_URI = process.env.MONGO_URL
// Les 3 connexions de src/db pointent vers la même Mongo en mémoire.
process.env.MONGODB_URI_ZONES = process.env.MONGO_URL
process.env.MONGODB_URI_EMPRISE_BATIE = process.env.MONGO_URL
