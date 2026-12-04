# loyer-paris-be (NodeJS)

## Description

Cette extension permet de savoir si le prix de votre loyer (ou futur loyer) est *potentiellement* légal ou non.
Ceci à pour but d'informer, et d'avertir les potentiels futurs locataires que certains loyers parisiens ne respectent pas l'encadrement des loyers, en vigueur depuis le 01/07/2019.

## Accessibilité

L'extension est disponible sur les sites suivants : seloger, leboncoin, pap, logic-immo, lefigaro-immo, et autres

* Disponible aussi sur Chrome : https://github.com/aymericdo/loyer-paris-chrome
* Disponible aussi sur Firefox : https://github.com/aymericdo/loyer-paris-firefox

## Extension store
* Chrome: https://chrome.google.com/webstore/detail/encadrement-loyers-paris/nkmghhgmpbngkbjnhpomddeglkpkkfeo?hl=fr
* Firefox: https://addons.mozilla.org/en-US/firefox/addon/encadrement-loyers-paris/

## Développement

Prérequis : Node 24 et npm 11 (voir `engines` dans `package.json`).

Optionnel, avec [devenv](https://devenv.sh) : `devenv shell` fournit Node et npm, `devenv up` lance un MongoDB local pour `npm run dev`.

```sh
npm ci
npm run lint
npm run format:check
npm test
npm run dev
```

## Sentry (v10+, natif OpenTelemetry)

L'instrumentation Sentry vit dans `src/instrument.ts` et est **préchargée avant l'application** pour que `Sentry.init` s'exécute avant le chargement d'express/mongoose (indispensable au tracing des routes en v10+) :

- dev : `npm run dev` → `tsx watch --import ./src/instrument.ts …`
- prod : `npm run start` → `node --import ./build/instrument.js …` (`build/instrument.js` est une entrée tsdown séparée)

## App Effect (`src/core`, LPB-10)

`src/core/server.ts` est l'app Effect (HttpRouter) qui remplacera l'entry Express `src/index.ts` (supprimée par T9) : une seule route `POST /:site/data/v2` (plus `POST /:site/data` → 410), le registre des sites dans `src/core/registry.ts`, `Analyse.run(site, body)` dans `src/core/analyse.ts`. L'entry Express reste en place et inchangée pour l'instant.

- dev : `npm run dev:core` → `tsx watch --import ./src/instrument.ts … src/core/server.ts` (Sentry préchargé pareil)
- prod : `npm run prod:core` → `node --import ./build/instrument.js … build/core/server.js`

Ne pas réimporter `./instrument` depuis `src/index.ts` : dans le bundle ESM, tous les imports sont évalués avant le corps du module, l'init arriverait trop tard. Variables d'environnement : `SENTRY_DSN`, `CURRENT_ENV` (`prod` → environnement Sentry `production`). En cas d'erreur 5xx, le lien Sentry publié sur Slack provient de `Sentry.lastEventId()` (lu dans le gestionnaire d'erreur d'`index.ts`).

Lint et formatage : `oxlint` / `oxfmt` (voir `.oxlintrc.json` et `.oxfmtrc.json`) — `npm run lint:fix` et `npm run format` pour corriger.

## Known gaps

- CI épinglée sur `ubuntu-24.04` : compatibilité 26.04 de mongodb-memory-server (tests) non vérifiée ; à tester avant le retrait de l'image.
- Version MongoDB de prod inconnue : `devenv up` lance la 8.3, possiblement différente.
