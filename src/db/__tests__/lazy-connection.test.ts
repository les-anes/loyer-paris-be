import { MongoClient } from 'mongodb'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { closeAllConnections, makeConnection } from '@db/db'

afterAll(closeAllConnections)
afterEach(() => vi.restoreAllMocks())

describe('db — connexion paresseuse', () => {
  it('makeConnection n’ouvre aucune connexion et connect() est mémoïsé', async () => {
    const connectSpy = vi.spyOn(MongoClient.prototype, 'connect')
    const conn = makeConnection(
      process.env.MONGODB_URI,
      'test-lazy',
      'loyer-paris-be',
    )

    expect(connectSpy).not.toHaveBeenCalled()

    const [first, second] = await Promise.all([conn.connect(), conn.connect()])

    expect(first).toBe(second)
    expect(connectSpy).toHaveBeenCalledTimes(1)

    await conn.close()
  })

  it('importer @db/db n’ouvre aucune connexion', async () => {
    vi.resetModules()
    const connectSpy = vi.spyOn(MongoClient.prototype, 'connect')

    await import('@db/db')

    expect(connectSpy).not.toHaveBeenCalled()
  })
})
