import { closeAllConnections } from '@db/db'
import { Response } from 'express'
import { disconnect } from 'mongoose'

/**
 * Réponse Express inerte. Partagée par tous les tests de sites.
 */
export function mockExpressResponse(): Response {
  const res = { json: jest.fn(), status: jest.fn() }
  res.status.mockReturnValue(res)
  return res as unknown as Response
}

/**
 * Ferme les connexions Mongo du module `@db/db`.
 *
 * Nécessaire même pour un test de mapping : importer un site déclenche
 * `db.ts`, qui ouvre des connexions au chargement du module. C'est un
 * couplage subi, pas voulu — à supprimer le jour où `db.ts` se connectera
 * paresseusement.
 */
export async function closeDbConnections(): Promise<void> {
  await closeAllConnections()
  await disconnect()
}
