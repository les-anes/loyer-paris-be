import { closeAllConnections } from '@db/db'

/**
 * Ferme les connexions Mongo du module `@db/db`.
 *
 * `@db/db` se connecte paresseusement (aucune I/O à l'import) : seuls les
 * tests qui touchent réellement Mongo ouvrent une connexion. Le driver garde
 * néanmoins son pool ouvert jusqu'à `close()`, d'où cette fermeture en fin de
 * suite. Sans connexion ouverte, c'est un no-op.
 */
export async function closeDbConnections(): Promise<void> {
  await closeAllConnections()
}
