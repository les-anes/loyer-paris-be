import { getPriceExcludingCharges } from '@services/helpers/charges'

// LPB-3 (finding 4) : des charges invalides (> 50 % du loyer) ne doivent pas
// être ignorées silencieusement. Avant le correctif, hasCharges=false forçait
// defaultCharges=0 -> getPriceExcludingCharges(100, 100, false) renvoyait 100.
describe('getPriceExcludingCharges', () => {
  it.each([
    // price, charges, hasCharges, attendu
    [100, 100, false, 90],
    [100, 100, true, 90],
    [100, 60, false, 90],
    [100, 60, true, 90],
    [100, 30, false, 70],
    [100, 30, true, 70],
    [100, 50, false, 50],
    [100, NaN, false, 100],
    [100, NaN, true, 90],
    [100, 0, false, 100],
  ])(
    'price=%i charges=%i hasCharges=%s -> %i',
    (price, charges, hasCharges, expected) => {
      expect(getPriceExcludingCharges(price, charges, hasCharges)).toBe(
        expected,
      )
    },
  )
})
