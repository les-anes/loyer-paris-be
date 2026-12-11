import { IncompleteRent } from '@db/db'
import { IncompleteAd } from '@interfaces/ad'
import { ApiError } from '@interfaces/shared'
import { PrettyLog } from '@services/helpers/pretty-log'

export enum ERROR_CODE {
  Other = 'other',
  Minimal = 'minimal',
  Address = 'address',
  BadLocation = 'badLocation',
  Colocation = 'colocation',
  Price = 'price',
  Surface = 'surface',
  Filter = 'filter',
  ApiAdresseError = 'apiAdresseError',
}

/**
 * Persistance des annonces incomplètes (reprises/analyses ultérieures).
 * Seul usage restant hors tests : le seam `Rents` de `src/core/services.ts`.
 * La réponse HTTP et le reporting d'erreur (logger, alerte Slack, statut)
 * sont portés par `src/core` (`routes.ts`, `errors.ts`, seam `Notifier`) ;
 * les anciens chemins Express ont été supprimés avec `src/index.ts`.
 */
export class ApiErrorsService {
  error: ApiError = null
  incompleteAd: IncompleteAd = null

  constructor(error: ApiError) {
    this.error = error
    this.incompleteAd = error?.incompleteAd
  }

  async saveIncompleteRent() {
    if (!(this.error?.isIncompleteAd && this.incompleteAd)) return

    const incompleteRent = {
      id: this.incompleteAd.id,
      url: this.incompleteAd.url,
      website: this.incompleteAd.website,
      errorType: this.error.error,
      errorMessage: this.error.msg,
      createdAt: new Date(),
      ...(this.incompleteAd.city != null && { city: this.incompleteAd.city }),
    }

    try {
      await IncompleteRent.insertOne(incompleteRent)
      PrettyLog.call('incomplete ad saved', 'green')
    } catch (err) {
      if (err.code === 11000) {
        PrettyLog.call('⚠️  incomplete ad already saved', 'red')
      } else {
        console.error(err)
      }
    }
  }
}
