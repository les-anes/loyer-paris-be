import { Zone } from '@db/zone.model'
import { InfoToFilter } from '@interfaces/ad'
import { EncadrementItem } from '@interfaces/shared'
import { AvailableMainCities } from '@services/city-config/main-cities'
import { FilterParent } from '@services/filters/encadrement-filter/filter-parent'

// vi.mock('fs') : on espionne/simule les lectures de l'arrêté sans toucher
// au gros fichier de tests voisin. failArrete simule un arrêté illisible.
let failArrete = false
const lectures: string[] = []

vi.mock('fs', async (importOriginal) => {
  const mod = await importOriginal<typeof import('fs')>()
  return {
    ...mod,
    readFileSync: (p: unknown, o?: unknown) => {
      if (String(p).includes('json-data/')) {
        lectures.push(String(p))
        if (failArrete) throw new Error('boom')
      }
      return mod.readFileSync(p as never, o as never)
    },
  }
})

class FileFilter extends FilterParent {
  constructor(mainCity: AvailableMainCities, over: Partial<InfoToFilter>) {
    super({ city: 'bordeaux', ...over } as unknown as InfoToFilter)
    this.mainCity = mainCity
  }

  protected async districtsMatched(): Promise<Zone[]> {
    return []
  }

  exposeRents(): EncadrementItem[] {
    return this.rangeRentsJson()
  }
}

describe('rangeRentsJson — cache Effect (review LPB-13 F2)', () => {
  it('met en cache un succès : une seule lecture disque', () => {
    const filter = new FileFilter('bordeaux', {
      rentalStartDate: new Date('2023-01-01'),
    })

    lectures.length = 0
    const a = filter.exposeRents()
    const b = filter.exposeRents()

    expect(a).toBe(b)
    expect(lectures).toHaveLength(1)
  })

  it('ne met pas en cache un échec : chaque appel relit le fichier', () => {
    const filter = new FileFilter('bordeaux', {
      rentalStartDate: new Date('2021-06-15'),
    })

    failArrete = true
    lectures.length = 0
    expect(() => filter.exposeRents()).toThrow('arrêté illisible')
    expect(() => filter.exposeRents()).toThrow('arrêté illisible')
    failArrete = false

    expect(lectures).toHaveLength(2) // l'échec n'est pas gardé 24 h
    expect(filter.exposeRents().length).toBeGreaterThan(0) // succès relu…
    expect(lectures).toHaveLength(3) // …puis mis en cache
  })
})
