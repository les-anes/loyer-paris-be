import * as Sentry from '@sentry/node'
import { PrettyLog } from '@services/helpers/pretty-log'
import { NameAndShameStory } from './name-and-shame-story'

export const registerManualStoryTrigger = (): void => {
  process.on('SIGUSR2', async () => {
    PrettyLog.call('Instagram Story: manual publication requested', 'yellow')
    try {
      const status = await new NameAndShameStory().call()
      PrettyLog.call(
        status === 'published'
          ? 'Instagram Story: published successfully'
          : 'Instagram Story: no eligible ad, publication skipped',
        status === 'published' ? 'green' : 'yellow',
      )
    } catch (error) {
      Sentry.captureException(error)
      console.error('Instagram Story: manual publication failed', error)
    }
  })
}
