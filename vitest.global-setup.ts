import { MongoMemoryServer } from 'mongodb-memory-server'

let mongo: MongoMemoryServer

/** Remplace @shelf/jest-mongodb : une Mongo en mémoire, URL dans MONGO_URL. */
export async function setup() {
  mongo = await MongoMemoryServer.create()
  process.env.MONGO_URL = mongo.getUri()
}

export async function teardown() {
  await mongo?.stop()
}
