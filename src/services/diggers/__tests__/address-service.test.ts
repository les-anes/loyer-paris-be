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

  // LPB-3 (finding 5) : `ad.coord?.lng && ad.coord?.lat` traitait 0 comme
  // absent (falsy) -> coordonnées (0,0) silencieusement jetées. Désormais
  // seul null/undefined écarte la coordonnée.
  it.each([
    [{ lng: 0, lat: 0 }],
    [{ lng: 0, lat: 48.85 }],
    [{ lng: 2.35, lat: 0 }],
  ])(
    'préserve les coordonnées fournies par l’annonce %j (zéro inclus)',
    async (coord) => {
      stubCompleted([result({ streetNumber: '' })])

      const service = new AddressService(
        'paris',
        '75011',
        ad({ address: '16 rue de la roquette', coord }),
      )
      const [, coordinates] = await service.getAddress()

      expect(coordinates).toEqual(coord)
    },
  )

  it('ignore toujours des coordonnées partiellement nulles', async () => {
    stubCompleted([result({ streetNumber: '' })])

    const service = new AddressService(
      'paris',
      '75011',
      ad({
        address: '16 rue de la roquette',
        coord: { lng: null, lat: 48.85 } as never,
      }),
    )
    const [, coordinates] = await service.getAddress()

    expect(coordinates).toBeNull()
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

  it('écarte un candidat sans code postal quand l’annonce en vise un', async () => {
    stubCompleted([
      {
        ...result(),
        item: {
          ...result().item,
          // State « postcode undefined » : le candidat ne peut pas être
          // vérifié, on ne le retient pas (fail closed sur le matching).
          postalCode: undefined as unknown as string,
        },
      },
    ])

    const service = new AddressService(
      'paris',
      '75011',
      ad({ address: '16 rue de la roquette' }),
    )
    await expect(service.getAddress()).resolves.toEqual([null, null, null])
  })

  it.each([
    ['place de la republique'],
    ['5 chemin des vignes'],
    ['3 cours de vincennes'],
    ['8 route de paris'],
    ['10 allée des lilas'],
    ['16 Rue de la Roquette'],
  ])('tente le géocodage pour « %s »', async (address) => {
    const spy = stubCompleted([result()])

    const service = new AddressService('paris', '75011', ad({ address }))
    await service.getAddress()

    expect(spy).toHaveBeenCalled()
  })

  it.each([
    // Revue round 2 (F6) : du texte courant ne doit déclencher
    // aucun appel geocodeur (sinon le fail closed casse le dig).
    ['Visite possible sur place, au cours de la semaine'],
    ['cheminement vers le métro facile'],
    ['appartement traversant avec place de parking'],
  ])('ne tente pas le géocodage sur « %s »', async (description) => {
    const spy = stubCompleted([result()])

    const service = new AddressService('paris', '75011', ad({ description }))
    await expect(service.getAddress()).resolves.toEqual([null, null, null])

    expect(spy).not.toHaveBeenCalled()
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

  it('ne demande rien pour une requête vide et rend [] (pas null)', async () => {
    const spy = vi.spyOn(AddressService, 'getAddresses')

    await expect(prototype.getAddressCompleted('paris', '')).resolves.toEqual(
      [],
    )

    expect(spy).not.toHaveBeenCalled()
  })
})
