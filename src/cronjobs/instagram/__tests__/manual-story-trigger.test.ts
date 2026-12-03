import * as Sentry from '@sentry/node'
import { PrettyLog } from '@services/helpers/pretty-log'
import { NameAndShameStory } from '../name-and-shame-story'
import { registerManualStoryTrigger } from '../manual-story-trigger'

jest.mock('@services/db/queries/get-shameful-ads', () => ({
  getShamefulAdsData: jest.fn(),
}))
jest.mock('@sentry/node', () => ({ captureException: jest.fn() }))
jest.mock('@services/helpers/pretty-log', () => ({
  PrettyLog: { call: jest.fn() },
}))

describe('manual Instagram Story trigger', () => {
  let previousListeners: NodeJS.SignalsListener[]

  beforeEach(() => {
    jest.clearAllMocks()
    previousListeners = process.listeners('SIGUSR2')
    registerManualStoryTrigger()
  })

  afterEach(() => {
    for (const listener of process.listeners('SIGUSR2')) {
      if (!previousListeners.includes(listener)) {
        process.removeListener('SIGUSR2', listener)
      }
    }
    jest.restoreAllMocks()
  })

  it.each(['published', 'skipped'] as const)(
    'handles SIGUSR2 and logs the %s result',
    async (status) => {
      const call = jest
        .spyOn(NameAndShameStory.prototype, 'call')
        .mockResolvedValue(status)

      process.emit('SIGUSR2', 'SIGUSR2')
      await new Promise<void>((resolve) => setImmediate(resolve))

      expect(call).toHaveBeenCalledTimes(1)
      expect(PrettyLog.call).toHaveBeenLastCalledWith(
        status === 'published'
          ? 'Instagram Story: published successfully'
          : 'Instagram Story: no eligible ad, publication skipped',
        status === 'published' ? 'green' : 'yellow',
      )
    },
  )

  it('catches publication failures and reports them', async () => {
    const error = new Error('Instagram unavailable')
    jest.spyOn(NameAndShameStory.prototype, 'call').mockRejectedValue(error)
    const logError = jest.spyOn(console, 'error').mockImplementation(() => {})

    process.emit('SIGUSR2', 'SIGUSR2')
    await new Promise<void>((resolve) => setImmediate(resolve))

    expect(Sentry.captureException).toHaveBeenCalledWith(error)
    expect(logError).toHaveBeenCalledWith(
      'Instagram Story: manual publication failed',
      error,
    )
  })
})
