---------------------------- MODULE coordinate_extraction ----------------------------
(***************************************************************************)
(* Model of src/services/diggers/address-service.ts getCoordinate.         *)
(*                                                                         *)
(* Bug hypothesis: `this.ad.coord?.lng && this.ad.coord?.lat` treats       *)
(* lng=0 or lat=0 as falsy -> coordinatesFromAd = null, even though        *)
(* (0, y) or (x, 0) are valid coordinates.                                 *)
(***************************************************************************)

EXTENDS Integers, FiniteSets

(***************************************************************************)
(* Part 1: coordinatesFromAd extraction — the falsy-zero bug               *)
(***************************************************************************)

(* TS: this.ad.coord?.lng && this.ad.coord?.lat
        ? { lng, lat } : null
   In JS, 0 is falsy. So lng=0 or lat=0 -> null. *)

(* Model with separate boolean flags for "has coord" and the values. *)
(* hasLng/hasLat model the JS truthiness check: 0 -> false, non-zero -> true *)

(* coordinatesFromAd returns a pair (lng, lat) or "null" *)
(* We model the result as: "null" or a record. To avoid TLC type errors,
   we use a tagged union approach with separate fields. *)

VARIABLES
  adLng,       \* the lng value from ad.coord (or -999 for "no coord")
  adLat,       \* the lat value from ad.coord (or -999 for "no coord")
  hasAdCoord   \* whether ad.coord exists at all

NoCoord == -999

Init ==
  /\ hasAdCoord \in {TRUE, FALSE}
  /\ adLng \in {NoCoord, 0, 2, 48, 123456789}
  /\ adLat \in {NoCoord, 0, 2, 48, 123456789}
  /\ (hasAdCoord = FALSE => (adLng = NoCoord /\ adLat = NoCoord))
  /\ (hasAdCoord = TRUE => (adLng # NoCoord /\ adLat # NoCoord))

Next == UNCHANGED <<adLng, adLat, hasAdCoord>>

Spec == Init /\ [][Next]_<<adLng, adLat, hasAdCoord>>

(* TS logic: coordinatesFromAd = (adLng && adLat) ? {lng, lat} : null
   In JS: 0 && anything = 0 (falsy), non-zero && non-zero = truthy *)
JsTruthy(x) == x # 0 /\ x # NoCoord

CoordinatesFromAdIsNull ==
  ~hasAdCoord \/ ~JsTruthy(adLng) \/ ~JsTruthy(adLat)

(* What the code SHOULD do: only null if coord is truly absent *)
CoordinatesFromAdShouldBeNull == ~hasAdCoord

(* INVARIANT: a valid coordinate with lng=0 or lat=0 should NOT be
   treated as missing. *)
InvZeroCoordPreserved ==
  hasAdCoord /\ (adLng = 0 \/ adLat = 0) => ~CoordinatesFromAdIsNull

(* INVARIANT: the extraction should match the "should" behavior *)
InvExtractionCorrect ==
  CoordinatesFromAdIsNull = CoordinatesFromAdShouldBeNull

=============================================================================
