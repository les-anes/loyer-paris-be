import { regexString } from '@services/helpers/regex'

describe("regexString('address')", () => {
  it.each([
    ['16 rue de la roquette', '16 rue de la roquette'],
    ['16 Rue de la Roquette', '16 Rue de la Roquette'],
    ['place de la republique', 'place de la republique'],
    ['10 allée des lilas', '10 allée des lilas'],
    ['5 chemin des vignes', '5 chemin des vignes'],
    ['3 cours de vincennes', '3 cours de vincennes'],
    ['8 route de paris', '8 route de paris'],
    ['avenue de la république', 'avenue de la république'],
    ['7 cité des fleurs', '7 cité des fleurs'],
  ])('matche « %s » en entier', (text, expected) => {
    expect(text.match(regexString('address'))?.[0]).toBe(expected)
  })

  it('ne matche pas un texte sans voie', () => {
    expect(
      'appartement lumineux proche commodités'.match(regexString('address')),
    ).toBeNull()
  })
})
