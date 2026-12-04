import type { Mock } from 'vitest'
import { Ad } from '@interfaces/ad'
import { ERROR_CODE } from '@services/api/errors'
import { AddressService } from '@services/diggers/address-service'
import { closeDbConnections } from '@test-utils/website-test-harness'


const ad = (over: Partial<Ad> = {}): Ad => ({ ...over }) as Ad

afterAll(closeDbConnections)

afterEach(() => {
  vi.restoreAllMocks()
})

type CompletedResult = {
  item: {
    address: string
    postalCode: string
    coordinate: { lng: number; lat: number }
  }
  score: number
  streetNumber: string
}[]

const prototype = AddressService.prototype as unknown as {
  getAddressCompleted: Mock
}

const stubCompleted = (result: CompletedResult) =>
  vi.spyOn(prototype, 'getAddressCompleted').mockResolvedValue(result)

const result = (
  over: Partial<CompletedResult[number]> = {},
): CompletedResult[number] => ({
  item: {
    address: '16 rue de la roquette',
    postalCode: '75011',
    coordinate: { lng: 2.37, lat: 48.85 },
  },
  score: 1,
  streetNumber: '16',
  ...over,
})

describe('AddressService.getAddress — du texte à l’adresse', () => {
  it('retient l’adresse numérotée et la classe en coordonnée précise', async () => {
    stubCompleted([result()])

    const service = new AddressService(
      'paris',
      '75011',
      ad({ address: '16 rue de la roquette' }),
    )
    const [street, coordinates, blurryCoordinates] = await service.getAddress()

    expect(street).toBe('16 rue de la roquette')
    expect(coordinates).toEqual({ lng: 2.37, lat: 48.85 })
    expect(blurryCoordinates).toBeNull()
  })

  it('classe une voie sans numéro en coordonnée floue', async () => {
    stubCompleted([result({ streetNumber: '' })])

    const service = new AddressService(
      'paris',
      '75011',
      ad({ address: '16 rue de la roquette' }),
    )
    const [street, coordinates, blurryCoordinates] = await service.getAddress()

    // Le numéro est retiré : on ne sait situer que la voie
    expect(street).toBe('rue de la roquette')
    expect(coordinates).toBeNull()
    expect(blurryCoordinates).toEqual({ lng: 2.37, lat: 48.85 })
  })

  it('préfère les coordonnées précises fournies par l’annonce', async () => {
    stubCompleted([result()])

    const service = new AddressService(
      'paris',
      '75011',
      ad({
        address: '16 rue de la roquette',
        coord: { lng: 2.3487234872394872, lat: 48.85661412345678 },
      }),
    )
    const [street, coordinates, blurryCoordinates] = await service.getAddress()

    expect(street).toBe('16 rue de la roquette')
    expect(coordinates).toEqual({
      lng: 2.3487234872394872,
      lat: 48.85661412345678,
    })
    expect(blurryCoordinates).toEqual({
      lng: 2.3487234872394872,
      lat: 48.85661412345678,
    })
  })

  it('se rabat sur le titre quand l’adresse ne donne rien', async () => {
    const spy = stubCompleted([])
    spy.mockResolvedValueOnce([]).mockResolvedValueOnce([result()])

    const service = new AddressService(
      'paris',
      '75011',
      ad({ address: '1 rue inconnue', title: '16 rue de la roquette' }),
    )
    const [street] = await service.getAddress()

    expect(street).toBe('16 rue de la roquette')
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('écarte un résultat qui n’est pas dans le code postal visé', async () => {
    stubCompleted([result()])

    const service = new AddressService(
      'paris',
      '75012',
      ad({ address: '16 rue de la roquette' }),
    )
    await expect(service.getAddress()).resolves.toEqual([null, null, null])
  })

  it('retient le meilleur score parmi les candidats', async () => {
    stubCompleted([
      result({
        score: 0.5,
        streetNumber: '15',
        item: { ...result().item, address: '15 rue a' },
      }),
      result({
        score: 0.9,
        streetNumber: '16',
        item: { ...result().item, address: '16 rue b' },
      }),
    ])

    const service = new AddressService(
      'paris',
      '75011',
      ad({ address: '16 rue de la roquette' }),
    )
    const [street] = await service.getAddress()

    expect(street).toBe('16 rue b')
  })

  it('rend trois fois null quand aucun texte ne contient d’adresse', async () => {
    const spy = stubCompleted([])

    const service = new AddressService(
      'paris',
      '75011',
      ad({
        address: 'rien du tout',
        title: 'non plus',
        description: 'toujours pas',
      }),
    )

    await expect(service.getAddress()).resolves.toEqual([null, null, null])
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('AddressService.getAddressCompleted', () => {
  it('traduit un item interne en candidat d’adresse', async () => {
    vi.spyOn(AddressService, 'getAddresses').mockResolvedValue([
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [2.37, 48.85] },
        properties: {
          label: '16 rue de la roquette 75011 Paris',
          score: 0.87,
          housenumber: '16',
          id: '75111_1_00016',
          name: '16 rue de la roquette',
          postcode: '75011',
          citycode: '75111',
          x: 2.37,
          y: 48.85,
          city: 'Paris',
          street: 'rue de la roquette',
        },
      },
    ])

    const service = new AddressService(
      'paris',
      '75011',
      ad({ address: '16 rue de la roquette' }),
    )
    const [street, coordinates] = await service.getAddress()

    expect(street).toBe('16 rue de la roquette')
    expect(coordinates).toEqual({ lng: 2.37, lat: 48.85 })
  })

  it('ne demande rien pour une requête vide', async () => {
    const spy = vi.spyOn(AddressService, 'getAddresses')

    await expect(prototype.getAddressCompleted('paris', '')).resolves.toBeNull()

    expect(spy).not.toHaveBeenCalled()
  })
})
