export const regexString = (value: string): RegExp => {
  const regex = {
    // Frontières de mot Unicode ((?<![\p{L}]) / (?![\p{L}\p{N}_]) — \b ASCII
    // casserait « allée »/« cité ») + gardes anti-prose sur les types
    // ambigus : « sur place », « manque de place », « place de parking »,
    // « en route », « au/aux/en cours », « chemin de fer » ne doivent pas
    // déclencher de géocodage. « ruelle » est explicite (avant : match
    // accidentel via rue+lle).
    address:
      /([0-9]+,?)? ?((bis|b|ter),?)? ?(?<![\p{L}])(?:rue|ruelle|avenue|passage|boulevard|faubourg|allee|allée|quai|impasse|square|bd|cite|cité|(?<!sur )(?<!de )(?<!en )place(?! de parking\b)|(?<!en )route|(?<!au )(?<!aux )(?<!en )(?<!dans le )(?<!dans les )cours|chemin(?! de fer\b))(?![\p{L}\p{N}_]) ?( ?[\p{L}'’-]+){0,4}/giu,
    roomCount: /([1-5]|un|deux|trois|quatre|cinq|six|sept)(?= ?(piece))/g,
    furnished: /(?<!(non-|non ))\bmeuble/g,
    nonFurnished: /(non-|non )\bmeuble/g,
    charges:
      /((?<=((?<! hors )charges locatives |(?<! hors )charges |(?<! hors )charge )(\D{0,4}))|(?<=\d{3,4}((|\.|,)\d{1,2})?(\D{0,5})?\+ ?))(\d{2,3}((|\.|,)\d{1,2})?)(?=( ?euros\b| ?€| ?e\b| ?eur\b| ?euro\b | ?de\b ?(charge(s)?)\b))/g,
    rentComplement:
      /((?<=(complement de loyer )(\D{0,4})))(\d{2,3}((|\.|,)\d{1,2})?)(?=( ?euros\b| ?€| ?e\b| ?eur\b| ?euro\b | ?de\b ?(charge(s)?)\b))/gi,
    hasCharges: /prix charge[s]? comprise[s]?/gi,
    surface: /((9|\d{2})((|\.|,)\d{1,2})?)(?= ?(m2\b|metre|m²))/gi,
    isHouse: /maison/gi,
    particulier: /particulier/gi,
    colocation:
      /(?<!\b(pas\s+de|sans|refus\s+de|aucune|ni)\s+)\bcolocation\b(?![^.!?]{0,50}\b(interdite|impossible|refusée|non\s?autorisée|interdiction)\b)/gi,
  }

  if (Object.keys(regex).includes(value)) {
    return regex[value]
  } else {
    return null
  }
}

export const getFirstMatchResult = (text: string, regex: RegExp): string => {
  return text?.match(regex) && text.match(regex)[0]
}
