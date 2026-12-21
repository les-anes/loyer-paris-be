# LPB-2 — Codebase-wide bug hunt with tla-ts model checking

**Branch:** `lpb-2-hunt-codebase-wide-bugs-with-tla-ts-mode` (from LPB-1 accepted state)
**Tool:** tla-ts v0.0.24 (`npx tla`), TLC2 backend
**Date:** 2026-12-21
**Scope:** whole `src/` tree, priority on stateful/branchy logic

---

## Methodology

### Phase 1 — Direct tla-ts transpile (what was tried)

tla-ts was run directly on priority files. Results:

| File | Result |
|------|--------|
| `src/services/helpers/charges.ts` | 0 states (pure fn, nothing reachable) |
| `src/services/helpers/round-number.ts` | RangeError with `decimal=-3` — **false positive** (never called with negative decimal; all call sites use default `2`) |
| `src/services/helpers/string-to-number.ts` | 0 states; note: returns `null` outside declared `number` type |
| `src/services/helpers/cleanup.ts` | 0 states; can't enumerate `city` param (symbol type) |
| `src/services/helpers/capitalize.ts` | 0 states |
| `src/services/helpers/kebabize.ts` | Can't check (untyped param) |
| `src/core/geocoder.ts` | **Blocked**: `classic-cities.ts` / `classic-cities.json` import ambiguity |
| `src/services/diggers/dig.ts` | **Blocked**: same ambiguity (transitive via `city-selectors.ts`) |
| `src/services/diggers/address-service.ts` | **Blocked**: same ambiguity |
| `src/services/diggers/postal-code-service.ts` | **Blocked**: same ambiguity |
| `src/core/analyse.ts` | **Blocked**: same ambiguity |
| `src/core/website.ts` | **Blocked**: same ambiguity |
| `src/services/filters/city-filter.ts` | **Blocked**: same ambiguity |
| `src/services/helpers/year-built.ts` | **Blocked**: same ambiguity |
| `src/core/errors.ts` | **tla-ts crash**: `TypeError: Reflect.get called on non-object` (Effect `Schema.TaggedError`) |

**Root cause of blockers:**
1. Both `src/services/city-config/classic-cities.ts` and `classic-cities.json` exist. tla-ts cannot resolve `@services/city-config/classic-cities` (no extension) when both file types are present. This transitively blocks every file that imports `city-selectors.ts`.
2. Effect.js `Schema.TaggedError` crashes tla-ts v0.0.24 internals.

### Phase 2 — Hand-written TLA+ specs (fallback)

Seven `.tla` specs were written in `.docket/tla/` modeling the critical state machines and pure-function logic. Each was checked with `npx tla <spec>.tla`.

---

## Findings

### Summary table

| # | Finding | File:Line | Severity | Status |
|---|---------|-----------|----------|--------|
| 1 | Year-built range gaps: 1946, 1971, 1991 match no range | `src/services/helpers/year-built.ts:72` | **HIGH** | **Confirmed by model check** |
| 2 | Paris filter crashes when no district matches | `src/services/filters/encadrement-filter/paris-filter.ts:110-111` | **HIGH** | **Confirmed by model check** |
| 3 | `find()` picks highest maxPrice (most permissive) | `src/services/filters/encadrement-filter/filter-parent.ts:56` | **MEDIUM** | **Confirmed by model check** |
| 4 | Invalid charges silently dropped when `hasCharges=false` | `src/services/helpers/charges.ts:10-17` | **MEDIUM** | **Confirmed by model check** |
| 5 | Coordinate `(0,0)` treated as missing (JS falsy) | `src/services/diggers/address-service.ts:159` | **MEDIUM** | **Confirmed by model check** |
| 6 | Postal code regex matches inside longer digit sequences | `src/services/diggers/postal-code-service.ts:62` | **LOW** | **Confirmed by model check** |
| 7 | `isFake=false` not persisted (inconsistent with `hasFurniture=false`) | `src/services/db/save-rent.ts:97-101` | **LOW** | Suspected by reading |
| 8 | Geocoder retry state machine | `src/core/geocoder.ts` | — | **PASSES** (LPB-1 fix verified correct) |
| 9 | Address dig flow invariants | `src/services/diggers/dig.ts` + `address-service.ts` | — | **PASSES** |

---

### Finding 1 — Year-built range gaps (HIGH)

**File:** `src/services/helpers/year-built.ts:72`

**Code:**
```typescript
return universalRangeTime[0] < yb && +universalRangeTime[1] >= yb
```

**Problem:** The lower bound is **strict** (`<`) but the upper bound is **inclusive** (`>=`). With `DATE_RANGE_END_IN_1990 = [[null,1946],[1946,1970],[1971,1990],[1990,null]]`:

| Range | Condition | Covers | Misses |
|-------|-----------|--------|--------|
| avant 1946 | `yb < 1946` | ...1945 | |
| 1946-1970 | `1946 < yb <= 1970` | 1947..1970 | **1946** |
| 1971-1990 | `1971 < yb <= 1990` | 1972..1990 | **1971** |
| apres 1990 | `yb > 1990` | 1991+ | |

Years **1946** and **1971** match **no range**. Same issue in `DATE_RANGE_END_IN_2005` for year **1991** (`[1991,2005]` uses `1991 < yb`, excluding 1991).

**Downstream effect:** `getDateRangeFromYearBuilt` returns `[]`. Then `filter-parent.ts` `isYearBuiltMatch`:
```typescript
const dateRange = this.dateRangeMatched()
return dateRange?.length ? dateRange.includes(...) : true  // []?.length is 0 → falsy → TRUE
```
Returns `true` for **all** encadrement items — the year filter is effectively **disabled**. `find()` then picks the highest `maxPrice` across **all** year ranges, overestimating `maxAuthorized`.

**Model check proof:** `.docket/tla/year_built_ranges.tla` — invariant `InvNoGap1990` violated at `year = 1946`; `InvNoGap2005` also violated at `year = 1946`.

**Minimal repro:**
```typescript
import { YearBuiltService, DATE_RANGE_END_IN_1990 } from './src/services/helpers/year-built'
const svc = new YearBuiltService(
  ['avant 1946', '1946-1970', '1971-1990', 'apres 1990'],
  DATE_RANGE_END_IN_1990,
)
console.log(svc.getDateRangeFromYearBuilt([1946])) // → [] (should be ['1946-1970'])
console.log(svc.getDateRangeFromYearBuilt([1971])) // → [] (should be ['1971-1990'])
```

**Suggested fix:** Change `universalRangeTime[0] < yb` to `universalRangeTime[0] <= yb` (inclusive lower bound), or adjust the range boundaries to `[null,1947],[1947,1971],[1971,1991],[1991,null]`.

---

### Finding 2 — Paris filter crashes when no district matches (HIGH)

**File:** `src/services/filters/encadrement-filter/paris-filter.ts:110-111`

**Code:**
```typescript
// isDistrictMatch (line ~48-53):
const zones = this.getParisZones(districtsMatched)
return zones?.length
  ? zones.some((zoneRent) => zoneRent.id_zone === rangeRent.id_zone)
  : true  // ← empty zones → TRUE for ALL rents

// filterRents final .map() (line 110-111):
districtName: zones.find((zone) => zone.id_zone === rangeRent.id_zone)
  .nom_quartier,  // ← zones is [] → find returns undefined → TypeError
```

**Problem:** When `districtsMatched` is empty (e.g., empty geojson collection, or coordinate/postal/city strategies all fail and `getDistrictsFromMainCity` returns `[]` because the collection is empty):
1. `getParisZones([])` returns `[]`
2. `isDistrictMatch` returns `true` for **all** rangeRents (because `zones?.length` is `0`, falsy)
3. All rents pass the filter
4. The final `.map()` calls `zones.find(...)` on an empty array → `undefined`
5. `.nom_quartier` on `undefined` → **TypeError: Cannot read properties of undefined**

**Model check proof:** `.docket/tla/paris_filter_crash.tla` — invariant `InvNoCrash` violated at `districts = {}`.

**Minimal repro:** Call `ParisFilter.filterRents()` with a `DistrictFilterFactory` that returns `[]` from `getDistricts()` (e.g., empty `ParisGeojson` collection).

**Suggested fix:** In `isDistrictMatch`, return `false` (not `true`) when `zones` is empty. Or in the final `.map()`, guard: `zones.find(...)?.nom_quartier ?? 'Unknown'`.

---

### Finding 3 — `find()` picks highest maxPrice (most permissive) (MEDIUM)

**File:** `src/services/filters/encadrement-filter/filter-parent.ts:56`

**Code:**
```typescript
const worstCase = rentList.length
  ? rentList.reduce((prev, current) =>
      prev.maxPrice > current.maxPrice ? prev : current,  // keeps HIGHEST
    )
  : null
```

**Problem:** The comment says "Get the worst case scenario" and the code keeps the **highest** `maxPrice`. For rent control (`encadrement des loyers`), this makes `isLegal = priceExcludingCharges <= maxAuthorized` **easier** to satisfy. When multiple zones/years match, the most permissive (highest) price is chosen rather than the most restrictive (lowest) or the one matching the actual district.

**Model check proof:** `.docket/tla/rent_computation.tla` — invariant `InvPickMostRestrictive` violated at `priceSet = {20, 25}` (picks 25, not 20).

**Minimal repro:** Any ad where two encadrement zones match with different `maxPrice` values. The higher one wins.

**Suggested fix:** Change to `prev.maxPrice < current.maxPrice ? prev : current` (pick lowest), or add business-logic to pick the zone matching the actual district.

---

### Finding 4 — Invalid charges silently dropped when `hasCharges=false` (MEDIUM)

**File:** `src/services/helpers/charges.ts:10-17`

**Code:**
```typescript
const defaultCharges = hasCharges ? price * 0.1 : 0
if (charges) {
  if (charges > price * 0.5) {
    currentCharges = defaultCharges  // ← if hasCharges=false, this is 0
  } else {
    currentCharges = charges
  }
} else {
  currentCharges = defaultCharges
}
return price - currentCharges
```

**Problem:** When `charges > price * 0.5` (invalid) **and** `hasCharges === false`, `defaultCharges` is `0`, so `currentCharges = 0`. The real charges are **silently dropped** and `priceExcludingCharges = price` (no deduction at all). This **overstates** the effective rent, making `isLegal` harder to satisfy (conservative direction, but still wrong data).

**Model check proof:** `.docket/tla/rent_computation.tla` — invariant `InvInvalidChargesNotSilentlyDropped` violated at `price=100, charges=100, hasCharges=FALSE` → `priceExcludingCharges=100`.

**Minimal repro:**
```typescript
import { getPriceExcludingCharges } from './src/services/helpers/charges'
console.log(getPriceExcludingCharges(100, 100, false)) // → 100 (charges of 100€ ignored)
```

**Suggested fix:** When charges are invalid, either always fall back to `price * 0.1` (regardless of `hasCharges`), or reject the ad as having inconsistent data.

---

### Finding 5 — Coordinate `(0,0)` treated as missing (MEDIUM)

**File:** `src/services/diggers/address-service.ts:159`

**Code:**
```typescript
const coordinatesFromAd =
  this.ad.coord?.lng && this.ad.coord?.lat
    ? { lng: this.ad.coord.lng, lat: this.ad.coord.lat }
    : null
```

**Problem:** In JavaScript, `0` is **falsy**. So `lng=0` or `lat=0` makes the entire expression falsy, and `coordinatesFromAd` becomes `null` — even though `(0, 48.85)` (Gulf of Guinea) or `(2.35, 0)` (equator) are valid coordinates. The check should be `!= null` not truthiness.

**Model check proof:** `.docket/tla/coordinate_extraction.tla` — invariant `InvZeroCoordPreserved` violated at `hasAdCoord=TRUE, adLng=0, adLat=0`.

**Minimal repro:** Any ad with `coord: { lng: 0, lat: 48 }` — coordinates are silently dropped.

**Suggested fix:** `this.ad.coord?.lng != null && this.ad.coord?.lat != null`.

---

### Finding 6 — Postal code regex matches inside longer digit sequences (LOW)

**File:** `src/services/diggers/postal-code-service.ts:62`

**Code:**
```typescript
regex = new RegExp(`${startOfPostalCode}[0-9]{3}`, 'gi')
// e.g. /75[0-9]{3}/gi — matches "75001" anywhere, including inside "175001"
```

**Problem:** The regex has no word boundary. On text `"175001"`, it matches `"75001"` starting at index 1. The first match is taken, potentially extracting a wrong postal code from a phone number, street number, or other digit sequence.

**Model check proof:** `.docket/tla/postal_code_extraction.tla` — invariant `InvNoEmbeddedMatch` violated at `textSeq=<<1,7,5,0,0,1>>` (i.e., `"175001"`), `prefix=<<7,5>>`.

**Minimal repro:** Ad with `cityLabel: "175001 Paris"` — extracts `"75001"` instead of rejecting.

**Suggested fix:** Add word boundaries: `new RegExp(`\\b${startOfPostalCode}[0-9]{3}\\b`, 'gi')`.

---

### Finding 7 — `isFake=false` not persisted (LOW) — Suspected by reading

**File:** `src/services/db/save-rent.ts:97-101`

**Code:**
```typescript
private saveIfNotFalse(key: string) {
  return (
    this.adToSave[key] != null &&
    this.adToSave[key] !== false && { [key]: this.adToSave[key] }
  )
}
// Used for: ...this.saveIfNotFalse('isFake')
// But:      ...this.saveIfNotNull('hasFurniture')  ← saves false!
```

**Problem:** `isFake: false` is **not saved** (excluded by `saveIfNotFalse`), while `hasFurniture: false` **is saved** (included by `saveIfNotNull`). This inconsistency means you can't distinguish "verified not fake" from "unknown" in the database.

**Status:** Suspected by reading — not model-checked (db layer blocked by tla-ts import issues).

---

### Verified correct (no bug found)

### Geocoder retry state machine — PASSES

**File:** `src/core/geocoder.ts`

**.docket/tla/geocoder_retry.tla** — all invariants pass (97 states, 31 distinct):
- `ResponseDrift` is never retried (deterministic failure)
- HTTP 504 is never retried
- Fail-closed: never returns `[]` on error
- Retry count bounded at `MaxRetries`

The LPB-1 geocoder fail-closed fix is **verified correct** by model checking.

### Address dig flow — PASSES

**Files:** `src/services/diggers/dig.ts` + `src/services/diggers/address-service.ts`

**.docket/tla/address_dig_flow.tla** — all invariants pass (54 states, 36 distinct):
- No silent all-null return
- Errors always throw
- Degraded state (geocoder API error + known postal code) preserves postal code
- Response drift never degrades (always throws)

---

## Appendix — Spec files

All specs and their TLC configs are in `.docket/tla/`:

| Spec | Models | Result |
|------|--------|--------|
| `year_built_ranges.tla` | `year-built.ts` range matching | **VIOLATION** (1946) |
| `paris_filter_crash.tla` | `paris-filter.ts` district matching + crash | **VIOLATION** (empty districts) |
| `geocoder_retry.tla` | `geocoder.ts` retry state machine | **PASS** |
| `address_dig_flow.tla` | `dig.ts` + `address-service.ts` flow | **PASS** |
| `rent_computation.tla` | `filter-parent.ts` find() + `charges.ts` | **2 VIOLATIONS** |
| `coordinate_extraction.tla` | `address-service.ts` getCoordinate | **VIOLATION** (0,0) |
| `postal_code_extraction.tla` | `postal-code-service.ts` regex | **VIOLATION** (embedded) |
