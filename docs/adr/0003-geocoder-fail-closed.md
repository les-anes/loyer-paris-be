# Geocodeur : fail closed au point d'étranglement `Geocoder.complete`, fini le `[]` silencieux

Status: accepted

## Décision

`Geocoder.complete` (src/core/geocoder.ts) est le point d'étranglement unique de
tout géocodage (route publique `GET /districts/address/:city` via
`AddressService.getAddresses`, et pipeline d'analyse via `DigService`).
Son contrat devient **fail closed** :

- requête < 4 caractères (ou vide) → `[]` sans appel HTTP ;
- réponse valide sans résultat (`status: "OK"`, `results: []`) → `[]` :
  c'est le seul « no match » légitime ;
- réponse illisible ou **dérivée** (schéma ne correspond plus à la forme de
  production) → `GeocoderUnavailable` immédiat, **sans retry** (défaillance
  déterministe), avec `Effect.logWarning` — jamais un `[]` silencieux ;
- **échec transitoire amont** : HTTP 5xx (sauf 504) **ou HTTP 200 avec
  `status` lisible ≠ `OK`** (ex. `{"status":"Error","error":"The request is
  taking too long to complete"}`, observé en live sous rafale — l'API
  advertise `x-ratelimit-limit-second: 1`) → 5 tentatives
  (1s, 2s, 4s, 8s) puis `GeocoderUnavailable` ;
- 504 → échec immédiat sans retry.

Le schéma `Completion` reflète la forme réelle relevée en live sur
data.geopf.fr (WGS84 degrés), **avec sa variance par `kind`** : `status`,
`results` et, par item, `fulltext`/`x`/`y` sont requis ; `street`,
`zipcode`, `city` sont optionnels car les items `kind: "locality"` (ex.
« Place Henri, 69003 Lyon ») n'ont pas de clé `street`. `toItems` retombe
sur le `fulltext` pour `name`/`id` quand `street` est absent. Seule une
structure illisible (enveloppe sans `status` lisible, `results` non tableau,
item sans `fulltext`/`x`/`y`) est une dérive → `GeocoderUnavailable`.

Appelants alignés :

- `legacy-routes.ts` `getAddresses` : sur `ApiAdresseError` → **502**
  `{error, msg}` ; toute autre erreur → **500**. Plus jamais `200 []` sur un
  échec (c'était indistinguable d'un « no match » pour l'extension).
  `q` absent/vide → 403 `missing params` (avant : TypeError non géré).
- `address-service.ts` `getAddressCompleted` : requête vide → `[]` (avant
  `null`, qui cassait le `.flat().filter(r => r.item…)` en aval).
- `dig.ts` : **inchangé**. Le repli sur le code postal connu en cas
  d'`ApiAdresseError` reste une dégradation assumée et tracée (PrettyLog) ;
  ce qui change, c'est que la dérive de réponse n'arrive plus chez lui sous
  forme de `[]` muet mais d'erreur typée. Sans code postal connu, l'erreur
  se propage (5xx).
- regex `address` (src/services/helpers/regex.ts) : types de voie manquants
  ajoutés (`place`, `chemin`, `route`, `cours` — `place` existait
  historiquement puis a été perdu), variantes accentuées (`allée`, `cité`),
  flag `i` (texte brut capitalisé : « 16 Rue de la Roquette » ne matchait
  pas) et `\p{L}` + flag `u` (caractères accentués dans le nom de voie).
  Sans match, le géocodage n'était jamais tenté. **Gardes anti-prose**
  (review round 2, F6) : frontières de mot Unicode (`(?<![\p{L}])` /
  `(?![\p{L}\p{N}_])` — `\b` ASCII casserait « allée »/« cité ») et
  lookbehinds/lookaheads sur les types ambigus pour que « sur place »,
  « manque de place », « place de parking », « en route », « au/aux/en
  cours », « chemin de fer », « cheminement » ne déclenchent aucun appel
  geocodeur ; « ruelle » devient un type explicite. **Limites assumées**
  (review round 3, F7) : les gardes sont heuristiques — des mentions
  sémantiquement ambiguës (« la place du village », « le cours de
  l'action ») matchent encore, car les bloquer casserait des formulations
  d'adresse légitimes (« la place de la république », « le cours de
  vincennes ») ; le filtre code postal et la blacklist `cleanup.address`
  restent les filets en aval.

## Options considérées

- **Garder le `[]` silencieux et logger seulement** (rejeté) : le symptôme
  (« pas de résultat ») reste indistinguable d'une panne pour les appelants ;
  c'est le bug d'origine.
- **Corriger chaque appelant séparément** (rejeté) : la dérive serait absorbée
  différemment selon les chemins ; un seul point d'étranglement fail closed
  couvre tous les courants et futurs appelants.
- **Exiger `street`/`zipcode`/`city` sur chaque item** (rejeté en review
  round 2, F4) : les items `kind: "locality"` n'ont pas de `street` en
  live ; les exiger transformait des réponses légitimes en 502. Restent
  requis : `fulltext`/`x`/`y` (présents sur tous les kinds observés).
- **Supprimer le repli code postal de `dig.ts`** (rejeté) : contrat existant
  couvert par `address-api-fallback.test.ts`, dégradation tracée ; hors scope
  du bug « [] silencieux ».

## Conséquences

- **Changement de contrat public** : `GET /districts/address/:city` répond
  502 (geocodeur en panne/dérivé) ou 500 au lieu de `200 []` ; le corps d'erreur
  est `{error, msg}`. L'extension doit traiter un statut ≥ 500 comme une
  indisponibilité, pas comme « aucune adresse ».
- Une dérive de l'API amont (champs renommés/supprimés) se manifeste désormais
  par des erreurs visibles (logs + 5xx) au lieu d'annonces sans adresse
  stockées silencieusement.
- Les échecs transitoires amont (HTTP 200 `status ≠ OK`, 5xx) sont retentés
  avec backoff exponentiel ; seule la dérive de forme échoue immédiatement.
- **Hazard connu non traité** : `digForAddressInText` lance ses appels de
  géocodage en concurrence (`Promise.all`) alors que l'API advertise
  `x-ratelimit-limit-second: 1` ; les retries avec backoff absorbent
  l'essentiel des transitoires, une sérialisation ou un throttle reste une
  piste d'amélioration ultérieure.
- Les fixtures de test et les commentaires de `src/interfaces/address.ts`
  reflètent la forme WGS84 live (degrés), plus Lambert-93 (mètres).
