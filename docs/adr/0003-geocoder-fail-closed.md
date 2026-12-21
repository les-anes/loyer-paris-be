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

Le schéma `Completion` est resserré sur la forme réelle relevée en live sur
data.geopf.fr (WGS84 degrés) : `status`, `results` et tous les champs d'item
(`fulltext`, `x`, `y`, `street`, `zipcode`, `city`) sont **requis**. Une dérive
de forme (ex. `zipcode` absent) fait donc échouer le décodage au point
d'étranglement au lieu d'être absorbée en aval.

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
  Sans match, le géocodage n'était jamais tenté.

## Options considérées

- **Garder le `[]` silencieux et logger seulement** (rejeté) : le symptôme
  (« pas de résultat ») reste indistinguable d'une panne pour les appelants ;
  c'est le bug d'origine.
- **Corriger chaque appelant séparément** (rejeté) : la dérive serait absorbée
  différemment selon les chemins ; un seul point d'étranglement fail closed
  couvre tous les courants et futurs appelants.
- **Laisser `zipcode` optionnel dans le schéma** (rejeté) : c'était la porte
  d'entrée du drop silencieux de tous les candidats par le filtre code postal
  de `digForAddressInText`.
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
