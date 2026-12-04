/**
 * Helper pur repris de l'ancien `validations.ts` Express : la validation de
 * `req.params.city` (ex-`paramMiddleware`) est désormais portée par le pont
 * `legacyGet` (`src/core/legacy-http.ts`).
 */
export function queryParamValidator(value: string): string | null {
  return value && value !== 'null' && value !== 'undefined' ? value : null
}
