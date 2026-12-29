import { closeAllConnections, makeConnection } from '@db/db'
import { PrettyLog } from '@services/helpers/pretty-log'

/**
 * LPB-17 F5 : le log dev des requêtes (commandStarted) exige
 * `monitorCommands: true` sur le MongoClient, et le log 'disconnected'
 * doit écouter un événement qui fire réellement à la fermeture
 * ('topologyClosed', pas 'close').
 */

describe('monitoring MongoClient (LPB-17 F5)', () => {
  afterAll(async () => {
    await closeAllConnections()
  })

  it("en dev (CURRENT_ENV=dev), commandStarted fire et 'disconnected' fire à la fermeture", async () => {
    const prevEnv = process.env.CURRENT_ENV
    process.env.CURRENT_ENV = 'dev'
    const logSpy = vi.spyOn(PrettyLog, 'call').mockImplementation(() => {})
    try {
      const conn = makeConnection(
        process.env.MONGODB_URI,
        'test-monitor',
        'loyer-paris-be',
      )
      let commandStarted = 0
      let topologyClosed = 0
      conn.client.on('commandStarted', () => commandStarted++)
      conn.client.on('topologyClosed', () => topologyClosed++)

      const db = await conn.connect()
      await db.collection('rents').find({}).toArray()
      expect(commandStarted).toBeGreaterThan(0)

      // le log dev des requêtes est bien émis via commandStarted
      expect(
        logSpy.mock.calls.some((c) =>
          String(c[0]).includes('MongoDB :: test-monitor'),
        ),
      ).toBe(true)

      await conn.client.close()
      expect(topologyClosed).toBe(1)
      expect(
        logSpy.mock.calls.some((c) =>
          String(c[0]).includes('disconnected test-monitor'),
        ),
      ).toBe(true)
    } finally {
      logSpy.mockRestore()
      process.env.CURRENT_ENV = prevEnv
    }
  })

  it('hors dev, monitorCommands est off : aucun commandStarted', async () => {
    // CURRENT_ENV === 'test' ici (vitest.setup.ts)
    const conn = makeConnection(
      process.env.MONGODB_URI,
      'test-no-monitor',
      'loyer-paris-be',
    )
    let commandStarted = 0
    conn.client.on('commandStarted', () => commandStarted++)

    const db = await conn.connect()
    await db.collection('rents').find({}).toArray()
    expect(commandStarted).toBe(0)

    await conn.client.close()
  })
})
