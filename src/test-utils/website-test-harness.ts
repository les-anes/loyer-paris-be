import { closeAllConnections } from '@db/db'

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
}
