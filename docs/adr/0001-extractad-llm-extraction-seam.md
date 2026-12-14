# extractAd : extraction LLM via ai SDK + DeepSeek, abandon des sélecteurs par site

Status: accepted

## Décision

`services/extraction/extract-ad.ts` expose un service Effect `Extractor`
(Layer `Extractor.live`, erreur typée `ExtractionFailed`, retry borné
`Schedule.recurs(2)` avec backoff 1s/2s sur l'appel brut au modèle seul,
échecs déterministes exclus via `until`) ainsi qu'un pont promise
`extractAd(html, platform)` pour les appelants historiques : HTML rendu ->
`Ad` validé (ou `null` si page non locative), via un seul schéma Effect
`ExtractedAd` qui remplace les interfaces `*Mapping` par site
(`src/interfaces/scrap-mapping.ts`). LPB-11 : zod est remplacé par Effect
Schema, exposé au SDK via `Schema.toStandardSchemaV1` +
`Schema.toStandardJSONSchemaV1` (ai v7 accepte tout Standard Schema V1 comme
`schema` de `generateObject` ; le convertisseur `jsonSchema` est requis car le
endpoint chat de DeepSeek n'a pas de json_schema natif). L'extraction passe
par `generateObject` du SDK `ai` avec `@ai-sdk/deepseek` (API DeepSeek
directe, `DEEPSEEK_API_KEY`, modèle dans `DEEPSEEK_MODEL`), avec un unique
retry en JSON mode texte et un timeout de 20s. Ces paquets (`ai`,
`@ai-sdk/deepseek`) passent de devDependencies à dependencies : ils sont
désormais importés par du code de production, pas seulement par le spike
LPB-1.

## Options considérées

- **ai SDK + @ai-sdk/deepseek (retenu)** : déjà spiké en LPB-1 (ai v7,
  deepseek 3.x) ; `generateObject` sur le endpoint chat répond en JSON mode
  (schéma en system prompt + validation Standard Schema côté client), le endpoint responses
  supporterait le json_schema natif ; `deepseek-flash` (V4) exige
  `thinking: { type: 'disabled' }` (latence médiane 1592ms vs 8864ms).
- **TanStack AI (rejeté)** : écosystème moins mature pour le structured output
  et aucun spike préalable dans ce repo ; aucun gain démontré
  pour notre cas (une seule extraction d'objet par page).

## Conséquences

- Un seul contrat d'extraction (schéma Effect `ExtractedAd`) remplace les 16 interfaces
  `*Mapping` et les sélecteurs CSS/jsdom par site : `Website.mapping()`
  appelle `extractAd` pour tous les sites et les sous-classes de sites ne
  gardent que leur configuration (plateforme, type d'annonceur).
- Guardrails (prix 100-20000 €, surface 5-500 m2) : rejet avec
  `{ error: ERROR_CODE.Price|Surface, msg }` + notification Slack ; une `Ad`
  invalide n'est jamais retournée ni persistée.
- Cache LRU en mémoire, TTL 24h, clé = sha256 du HTML réduit.
- Les valeurs extraites passent toujours par les helpers `cleanup.*`.
