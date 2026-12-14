/* oxlint-disable no-console */
import { Effect, Logger } from 'effect'

// Codes ANSI "bright" de l'ancien cli-color, appliqués via un Logger Effect.
const COLORS: Record<string, string> = {
  red: '91',
  blue: '94',
  green: '92',
  yellow: '93',
}

const makeLogger = (color?: string): Logger.Logger<unknown, void> =>
  Logger.make(({ message, date }) => {
    const text = `[${date.toISOString()}] ${Array.isArray(message) ? message.join(' ') : String(message)}`
    const code = color ? COLORS[color] : undefined
    console.log(code ? `\u001b[${code}m${text}\u001b[39m` : text)
  })

export class PrettyLog {
  static call(message: string, color?: string) {
    if (process.env.CURRENT_ENV === 'test') return

    Effect.runSync(
      Effect.provideService(
        Effect.log(message),
        Logger.CurrentLoggers,
        new Set([makeLogger(color)]),
      ),
    )
  }
}
