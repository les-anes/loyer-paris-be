import { IncompleteRent } from '@db/db'
import { ApiErrorsService, ERROR_CODE } from '@services/api/errors'
import { PrettyLog } from '@services/helpers/pretty-log'
import { closeDbConnections } from '@test-utils/website-test-harness'

afterAll(closeDbConnections)
afterEach(() => vi.restoreAllMocks())

const apiError = (over: object = {}) => ({
  error: ERROR_CODE.Minimal,
  msg: 'un message',
  ...over,
})

const service = (over: object = {}) =>
  new ApiErrorsService(apiError(over) as never)

describe('ApiErrorsService — annonce incomplète', () => {
  const saveRent = () =>
    vi.spyOn(IncompleteRent, 'insertOne').mockResolvedValue(undefined as never)

  const incompleteAd = (over: object = {}) => ({
    id: '42',
    website: 'orpi',
    url: 'https://orpi.fr/42',
    ...over,
  })

  let saved: Record<string, unknown>
  const captureSaved = () =>
    vi.spyOn(IncompleteRent, 'insertOne').mockImplementation(async (doc) => {
      saved = doc as Record<string, unknown>
    })

  it('n’enregistre rien sans annonce incomplète', async () => {
    const save = saveRent()

    await service({ isIncompleteAd: true }).saveIncompleteRent()

    expect(save).not.toHaveBeenCalled()
  })

  it('n’enregistre rien quand le drapeau manque', async () => {
    const save = saveRent()

    await new ApiErrorsService({
      error: ERROR_CODE.BadLocation,
      msg: 'm',
      incompleteAd: incompleteAd(),
    } as never).saveIncompleteRent()

    expect(save).not.toHaveBeenCalled()
  })

  it('enregistre l’annonce avec sa ville', async () => {
    captureSaved()

    await new ApiErrorsService({
      error: ERROR_CODE.BadLocation,
      msg: 'ville introuvable',
      isIncompleteAd: true,
      incompleteAd: incompleteAd({ city: 'paris' }),
    } as never).saveIncompleteRent()

    expect(saved.id).toBe('42')
    expect(saved.url).toBe('https://orpi.fr/42')
    expect(saved.website).toBe('orpi')
    expect(saved.errorType).toBe(ERROR_CODE.BadLocation)
    expect(saved.errorMessage).toBe('ville introuvable')
    expect(saved.city).toBe('paris')
  })

  it('omet la ville quand elle est inconnue', async () => {
    captureSaved()

    await new ApiErrorsService({
      error: ERROR_CODE.BadLocation,
      msg: 'm',
      isIncompleteAd: true,
      incompleteAd: incompleteAd(),
    } as never).saveIncompleteRent()

    expect(saved).not.toHaveProperty('city')
  })

  it('annonce l’enregistrement', async () => {
    const log = vi.spyOn(PrettyLog, 'call')
    saveRent()

    await new ApiErrorsService({
      error: ERROR_CODE.BadLocation,
      msg: 'm',
      isIncompleteAd: true,
      incompleteAd: incompleteAd(),
    } as never).saveIncompleteRent()

    expect(log).toHaveBeenCalledWith('incomplete ad saved', 'green')
  })

  it('tolère un doublon sans bruit', async () => {
    const log = vi.spyOn(PrettyLog, 'call')
    vi.spyOn(IncompleteRent, 'insertOne').mockRejectedValue({
      code: 11000,
    })

    await new ApiErrorsService({
      error: ERROR_CODE.BadLocation,
      msg: 'm',
      isIncompleteAd: true,
      incompleteAd: incompleteAd(),
    } as never).saveIncompleteRent()

    expect(log).toHaveBeenCalledWith('⚠️  incomplete ad already saved', 'red')
  })

  it('journalise les autres pannes d’enregistrement', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const error = new Error('mongo down')
    vi.spyOn(IncompleteRent, 'insertOne').mockRejectedValue(error)

    await new ApiErrorsService({
      error: ERROR_CODE.BadLocation,
      msg: 'm',
      isIncompleteAd: true,
      incompleteAd: incompleteAd(),
    } as never).saveIncompleteRent()

    expect(consoleError).toHaveBeenCalledWith(error)
  })

  it('ne fait pas échouer l’appelant sur une panne d’enregistrement', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(IncompleteRent, 'insertOne').mockRejectedValue(
      new Error('mongo down'),
    )

    await expect(
      new ApiErrorsService({
        error: ERROR_CODE.BadLocation,
        msg: 'm',
        isIncompleteAd: true,
        incompleteAd: incompleteAd(),
      } as never).saveIncompleteRent(),
    ).resolves.toBeUndefined()
  })
})
