export function getPriceExcludingCharges(
  price: number,
  charges: number,
  hasCharges: boolean,
): number {
  const defaultCharges = hasCharges ? price * 0.1 : 0
  let currentCharges = 0

  if (charges) {
    if (charges > price * 0.5) {
      // Charges invalides (> 50 % du loyer) : ne pas les ignorer
      // silencieusement — on retombe sur l'estimée à 10 % dans tous les cas,
      // même quand hasCharges est false (LPB-3 finding 4 : avant,
      // defaultCharges valait 0 et les charges disparaissaient).
      currentCharges = price * 0.1
    } else {
      currentCharges = charges
    }
  } else {
    currentCharges = defaultCharges
  }

  return price - currentCharges
}
