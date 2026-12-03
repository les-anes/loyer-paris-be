# extractAd : extraction LLM via ai SDK + DeepSeek, abandon des sélecteurs par site

Status: accepted

## Décision

`services/extraction/extract-ad.ts` expose `extractAd(html, platform)` : HTML
rendu -> `Ad` validé (ou `null` si page non locative), via un seul schéma zod
partagé `ExtractedAd` qui remplace les interfaces `*Mapping` par site
(`src/interfaces/scrap-mapping.ts`). L'extraction passe par `generateObject`
du SDK `ai` avec `@ai-sdk/deepseek` (API DeepSeek directe, `DEEPSEEK_API_KEY`,
modèle dans `DEEPSEEK_MODEL`), avec un unique retry en JSON mode texte et un
timeout de 20s. Ces trois paquets (`ai`, `@ai-sdk/deepseek`, `zod`) passent de
devDependencies à dependencies : ils sont désormais importés par du code de
production, pas seulement par le spike LPB-1.

## Options considérées

- **ai SDK + @ai-sdk/deepseek (retenu)** : déjà spiké en LPB-1 (ai v7,
  deepseek 3.x) ; `generateObject` sur le endpoint chat répond en JSON mode
  (schéma en system prompt + parse zod client), le endpoint responses
  supporterait le json_schema natif ; `deepseek-flash` (V4) exige
  `thinking: { type: 'disabled' }` (latence médiane 1592ms vs 8864ms).
- **TanStack AI (rejeté)** : écosystème moins mature pour le structured output
  avec zod 4 et aucun spike préalable dans ce repo ; aucun gain démontré
  pour notre cas (une seule extraction d'objet par page).

## Conséquences

- Un seul contrat d'extraction (schéma zod) au lieu de 16 interfaces
  `*Mapping` et des sélecteurs CSS/jsdom par site ; la suppression des
  sélecteurs existants a été faite dans LPB-3 : `Website.mapping()` appelle
  `extractAd` pour tous les sites et les sous-classes ne gardent que leur
  configuration (plateforme, type d'annonceur).
- Guardrails (prix 100-20000 €, surface 5-500 m2) : rejet avec
  `{ error: ERROR_CODE.Price|Surface, msg }` + notification Slack ; une `Ad`
  invalide n'est jamais retournée ni persistée.
- Cache LRU en mémoire, TTL 24h, clé = sha256 du HTML réduit.
- Les valeurs extraites passent toujours par les helpers `cleanup.*`.
