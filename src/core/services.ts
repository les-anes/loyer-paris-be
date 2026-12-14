import { Context, Effect, Layer } from 'effect'
import { IncompleteAd } from '@interfaces/ad'
import { Slack } from '@messenger/slack'
import { ApiErrorsService } from '@services/api/errors'
import { SaveRentService } from '@services/db/save-rent'
import { AdRejected, Unexpected } from './errors'

type RentInfo = ConstructorParameters<typeof SaveRentService>[0]

/** Seam persistance : Mongo derrière deux opérations. */
export class Rents extends Context.Service<
  Rents,
  {
    readonly save: (info: RentInfo) => Effect.Effect<void, Unexpected>
    readonly saveIncomplete: (
      ad: IncompleteAd,
      e: AdRejected,
    ) => Effect.Effect<void>
  }
>()('Rents') {
  static layer = Layer.succeed(
    Rents,
    Rents.of({
      save: (info) =>
        Effect.tryPromise({
          try: () => new SaveRentService(info).save(),
          catch: (cause) => new Unexpected({ operation: 'Rents.save', cause }),
        }),
      saveIncomplete: (ad, e) =>
        Effect.promise(() =>
          new ApiErrorsService({
            error: e.code,
            msg: e.msg,
            isIncompleteAd: e.incomplete,
            incompleteAd: ad,
          }).saveIncompleteRent(),
        ),
    }),
  )
}

/** Seam alerting : Slack derrière une opération qui ne peut pas échouer. */
export class Notifier extends Context.Service<
  Notifier,
  { readonly send: (channel: string, text: string) => Effect.Effect<void> }
>()('Notifier') {
  static layer = Layer.sync(Notifier, () => {
    const slack = new Slack()
    return Notifier.of({
      send: (channel, text) =>
        Effect.promise(() => slack.sendMessage(channel, text)),
    })
  })
}
