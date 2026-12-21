# find() retient le barème le plus permissif (maxPrice le plus élevé) — bénéfice du doute

Status: accepted

## Décision

`FilterParent.find()` (`src/services/filters/encadrement-filter/filter-parent.ts`)
réduit la liste des barèmes correspondants en gardant le `maxPrice` le **plus
élevé**, et non le plus restrictif. Ce comportement est **assumé** (LPB-3,
finding 3 du hunt tla-ts LPB-2 : wontfix) et documenté ici parce qu'il est
difficile à inverser : il décide quelles annonces sont publiques comme
« illégales ».

Quand plusieurs barèmes correspondent à une annonce (zone incertaine,
plusieurs tranches d'époque), `maxAuthorized = maxPrice * surface` est calculé
sur le barème le plus permissif. Une annonce n'est déclarée illégale
(`isLegal = priceExcludingCharges <= maxAuthorized`, `src/core/website.ts`)
que si son loyer hors charges dépasse **même** le barème le plus permissif
applicable.

## Justification

- L'application publie des annonces comme illégales (name & shame) : une
  accusation à tort a un coût réel (diffamation). Le bénéfice du doute va à
  l'annonceur quand le barème applicable est incertain.
- Le comportement est couvert par un test explicite depuis avant le hunt :
  `encadrement-filter.test.ts` — « find() retient le barème le plus cher
  (pire cas) » (maxPrice 30 retenu face à {10, 30, 20}).
- Le hunt LPB-2 avait confirmé par model checking que le code choisit le MAX
  (`rent_computation.tla`, invariant `InvPickMostRestrictive` violé avec
  `priceSet = {20, 25}`) mais signalé que le caractère bogue ou intentionnel
  dépendait de la logique métier. Décision du captain (session LPB-3) :
  **conserver le MAX**, documenter l'intention, ne pas changer le comportement.

## Conséquences

- Le commentaire « Get the worst case scenario » est remplacé par un
  commentaire explicite dans `find()` renvoyant à cet ADR.
- Passer au MIN (barème le plus restrictif) augmenterait le nombre d'annonces
  déclarées illégales — y compris à tort — : cela exige une nouvelle décision
  métier et la mise à jour du test « pire cas ».
- Conséquence assumée : des loyers réellement au-dessus du barème le plus
  restrictif mais sous le plus permissif ne sont pas signalés.
