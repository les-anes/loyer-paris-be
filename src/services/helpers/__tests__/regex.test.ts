import { regexString } from '@services/helpers/regex'

describe("regexString('address')", () => {
  it.each([
    ['16 rue de la roquette', '16 rue de la roquette'],
    ['16 Rue de la Roquette', '16 Rue de la Roquette'],
    ['place de la republique', 'place de la republique'],
    ['12 place de la république', '12 place de la république'],
    ['place henri lyon', 'place henri lyon'],
    ['10 allée des lilas', '10 allée des lilas'],
    ['5 chemin des vignes', '5 chemin des vignes'],
    ['3 cours de vincennes', '3 cours de vincennes'],
    ['cours jean jaures', 'cours jean jaures'],
    ['8 route de paris', '8 route de paris'],
    ['avenue de la république', 'avenue de la république'],
    ['7 cité des fleurs', '7 cité des fleurs'],
    ['2 ruelle des lilas', '2 ruelle des lilas'],
    ['16rue de la paix', '16rue de la paix'],
  ])('matche « %s » en entier', (text, expected) => {
    expect(text.match(regexString('address'))?.[0]).toBe(expected)
  })

  it.each([
    // Revue round 2 (F6) : du texte courant ne doit jamais déclencher
    // de géocodage.
    ['Visite possible sur place, au cours de la semaine'],
    ['cheminement vers le métro facile'],
    ['appartement traversant avec place de parking'],
    ['manque de place pour le vélo'],
    ['en route vers le métro'],
    ['le chemin de fer passe derrière'],
    ['la grue du chantier est visible'],
    ['appartement très excité par le quartier'],
    ['visite aux cours des visites possibles'],
    ['appartement lumineux proche commodités'],
  ])('ne matche pas le texte courant « %s »', (text) => {
    expect(text.match(regexString('address'))).toBeNull()
  })
})
