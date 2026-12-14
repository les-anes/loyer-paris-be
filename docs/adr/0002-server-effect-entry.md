# Serveur : `src/core/server.ts` (Effect HttpRouter) comme entrée unique, suppression d'Express

Status: accepted

## État (décision)

`src/core/server.ts` est l'unique entrée de l'application. C'est une app
Effect servie par `@effect/platform-node` (`NodeHttpServer.layer` sur
`node:http`) : `HttpRouter` avec CORS, deux routes métier —
`POST /:site/data/v2` (analyse d'une annonce) et `POST /:site/data` →
410 `deprecated` — le registre des sites dans `src/core/registry.ts`, et
`Analyse.run(site, body)` dans `src/core/analyse.ts`. Le pipeline
(mapping → dig → filtre → persistance → sérialisation) est l'Effet
`analyse` de `src/core/website.ts`, les effets de bord passent par les
seams `Rents` / `Notifier` (`src/core/services.ts`), les erreurs sont
typées (`AdRejected` 4xx, `Unexpected` 5xx, `src/core/errors.ts`).

L'ancien serveur Express est supprimé : `src/index.ts` et `src/api/**` (les
16 contrôleurs de sites + stats/shop/simulator/districts/cities/version/
instagram-story). Les méthodes couplées à la réponse Express sur `Website`
(`analyse()`/`digData()`/`res`) sont remplacées par `src/core`. Les paquets
`express`, `cors`, `@types/express`, `@types/cors`,
`@types/express-serve-static-core` sortent de `package.json`.

Les routes publiques en lecture seule (GET `/version`, `/cities/list`,
`/shop`, `/simulator/:city`, `/simulator/mon-loyer/:city`,
`/districts/geojson|list|address/:city`, `/stats/*`,
`/instagram-story/latest.jpg`) sont **portées** dans `src/core` via
`src/core/legacy-routes.ts` + le pont `src/core/legacy-http.ts`
(`legacyGet`) : les handlers historiques `(req, res) => …` y sont servis
par le `HttpRouter` Effect avec les mêmes routes, statuts et corps (le
`paramMiddleware` de ville devient le `cityCheck` du pont). `GET
/instagram-story/latest.jpg` reste servi pour le cron `NameAndShameStory`
(Meta fetch `INSTAGRAM_STORY_IMAGE_URL`). `express.static('./json-data')`
n'est pas repris (fichiers statiques servis à la racine) — voir proof.

Entrées et scripts : `tsdown` ne bundle plus que `src/core/server.ts` +
`src/instrument.ts` ; `npm run dev` → `tsx watch … src/core/server.ts`,
`npm run start` → `npm run prod` → `node --import ./build/instrument.js
… build/core/server.js`, `Dockerfile` `CMD ["npm", "run", "prod"]`. Sentry
reste préchargé via `--import ./src/instrument.ts` (dev) /
`--import ./build/instrument.js` (prod) pour s'initialiser avant les
modules de l'app.

## Options rejetées

- **Garder Express** (rejeté) : double entrée (Express + Effect), deux
  gestionnaires d'erreur, `res` couplé au domaine, 16 routeurs montés à
  la main. Aucun avantage à garder un framework dont il ne reste que le
  squelette une fois `src/core` en place.
- **Hono** (rejeté) : autre framework HTTP, même coût de double stack qu'Express ;
  `effect/http` + `@effect/platform-node` fournissent déjà le routeur, le CORS,
  le parsing de body et le serveur Node sans dépendance supplémentaire.
- **Garder mongoose** (rejeté) : le pilote natif `mongodb` suffit ; `src/db`
  encode/décode déjà via Effect Schema, mongoose n'apportait plus de couche
  utile et ajoutait un ORM au-dessus d'un usage orienté document.
- **Garder jest** (rejeté) : `vitest` est déjà l'outillage de test (config,
  globals, run en CI) ; deux runners de test n'apportent rien.

## Conséquences

- Une seule route par version d'API, le site étant un paramètre
  (`/:site/data/v2`) : plus de 16 routeurs, plus de montage manuel.
- Contrat HTTP historique conservé : `200` + JSON de l'annonce, 4xx avec
  `{error, msg, isIncompleteAd?, incompleteAd?}` et statut porté par
  `AdRejected`, 410 `deprecated` sur `/:site/data`, 404 pour un site
  inconnu, 500 vide + notification Slack/Sentry. Couvert par
  `src/core/__tests__/routes.test.ts`.
- `Website` (sous-classes par site) ne garde que sa configuration et
  `mapping()` ; le registre (`src/core/registry.ts`) en fait la source du
  mapping par site.
- `ApiErrorsService` est réduit à la persistance des annonces incomplètes
  (`saveIncompleteRent`, utilisée par le seam `Rents`) ; la réponse HTTP
  et le reporting d'erreur (logger, alerte Slack, statut) sont remplacés
  par `src/core/routes.ts` + le seam `Notifier` + `AdRejected.status`.
