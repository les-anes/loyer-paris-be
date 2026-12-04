// Remplace dotenv/config : charge .env s'il existe (secrets E2E), sans l'exiger.
try {
  process.loadEnvFile('.env')
} catch {
  /* pas de .env : CI */
}
process.env.CURRENT_ENV = 'test'
process.env.MONGODB_URI = process.env.MONGO_URL
