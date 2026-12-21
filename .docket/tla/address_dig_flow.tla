---------------------------- MODULE address_dig_flow ----------------------------
(***************************************************************************)
(* Model of src/services/diggers/dig.ts digForAddress +                    *)
(* src/services/diggers/address-service.ts getAddress/digForAddressInText. *)
(*                                                                         *)
(* Flow:                                                                   *)
(* 1. PostalCodeService.getPostalCode(ad) -> postalCode (or null)          *)
(* 2. AddressService.getAddress() tries [ad.address, ad.title, ad.desc]    *)
(*    a. For each text, regex-match addresses                              *)
(*    b. Geocode each query via Geocoder.complete                          *)
(*    c. Filter by postalCode, sort by score, pick best                    *)
(*    d. If found: setCoordinates, return [address, coord, blurryCoord]    *)
(* 3. On ApiAdresseError: if postalCode known, fallback [null,null,null]   *)
(*    (degradation assumée per ADR-0003); else rethrow                     *)
(* 4. If !address && !postalCode && !coordinates -> throw Address error    *)
(*                                                                         *)
(* Invariants:                                                             *)
(* 1. Never returns all-null [address, postalCode, coordinates] without    *)
(*    throwing (the "no result" case must be an error, not silent nulls)   *)
(* 2. When geocoder fails AND postalCode is known, address=null but        *)
(*    postalCode is preserved (degradation tracée)                         *)
(* 3. When geocoder fails AND postalCode is unknown, error propagates      *)
(*                                                                         *)
(* Run: npx tla .docket/tla/address-dig-flow.tla                           *)
(***************************************************************************)

EXTENDS Integers, FiniteSets

(***************************************************************************)
(* State machine                                                           *)
(***************************************************************************)

VARIABLES
  postalCode,     \* string or "null"
  address,        \* string or "null"
  coordinates,    \* "set" or "null"
  geocoderState,  \* "ok", "api_error", "drift"
  textIndex,      \* which text source we're on (0=address, 1=title, 2=desc, 3=done)
  outcome,        \* "pending", "success", "degraded", "error"
  threw           \* boolean: did we throw?

Vars == <<postalCode, address, coordinates, geocoderState, textIndex, outcome, threw>>

TextSources == 0..2

Init ==
  /\ postalCode \in {"null", "75001", "69003"}
  /\ address = "null"
  /\ coordinates = "null"
  /\ geocoderState \in {"ok", "api_error", "drift"}
  /\ textIndex = 0
  /\ outcome = "pending"
  /\ threw = FALSE

(* Step: try to find address in current text source *)
TryText ==
  /\ outcome = "pending"
  /\ textIndex <= 2
  /\ IF geocoderState = "ok"
     THEN \* geocoder works: may or may not find an address
          \/ /\ address' = "10 rue de la paix"
             /\ coordinates' = "set"
             /\ outcome' = "success"
             /\ UNCHANGED <<postalCode, geocoderState, textIndex, threw>>
          \/ /\ textIndex' = textIndex + 1
             /\ UNCHANGED <<postalCode, address, coordinates, geocoderState, outcome, threw>>
     ELSE \* geocoder failed
       IF geocoderState = "api_error" /\ postalCode # "null"
       THEN \* ADR-0003: degradation assumée — fallback to postalCode
            /\ outcome' = "degraded"
            /\ address' = "null"
            /\ coordinates' = "null"
            /\ UNCHANGED <<postalCode, geocoderState, textIndex, threw>>
       ELSE \* api_error without postalCode, or drift: error propagates
            /\ outcome' = "error"
            /\ threw' = TRUE
            /\ UNCHANGED <<postalCode, address, coordinates, geocoderState, textIndex>>

(* Step: all texts exhausted without finding address *)
AllTextsExhausted ==
  /\ outcome = "pending"
  /\ textIndex > 2
  /\ IF postalCode = "null" /\ coordinates = "null"
     THEN \* dig.ts: if (!address && !postalCode && !coordinates) throw
          /\ outcome' = "error"
          /\ threw' = TRUE
          /\ UNCHANGED <<postalCode, address, coordinates, geocoderState, textIndex>>
     ELSE \* postalCode known: return [null, postalCode, null, null, null]
          /\ outcome' = "degraded"
          /\ UNCHANGED <<postalCode, address, coordinates, geocoderState, textIndex, threw>>

Next ==
  IF outcome = "pending"
  THEN TryText \/ AllTextsExhausted
  ELSE UNCHANGED Vars

(* ---- INVARIANTS ---- *)

(* INVARIANT 1: never silently return all-null.
   If outcome is "success" or "degraded" (i.e., digForAddress returned
   normally), then at least one of address/postalCode/coordinates is set. *)
InvNoSilentNull ==
  (outcome = "success" \/ outcome = "degraded") =>
    (address # "null" \/ postalCode # "null" \/ coordinates # "null")

(* INVARIANT 2: when outcome is "error", threw must be TRUE. *)
InvErrorThrows ==
  outcome = "error" => threw = TRUE

(* INVARIANT 3: when degraded due to api_error, postalCode must be known. *)
InvDegradedHasPostalCode ==
  (outcome = "degraded" /\ geocoderState = "api_error") => postalCode # "null"

(* INVARIANT 4: drift never degrades — it always throws.
   (ADR-0003: dérive de forme -> GeocoderUnavailable immédiat, pas de repli.) *)
InvDriftNeverDegrades ==
  geocoderState = "drift" => outcome # "degraded"

Spec == Init /\ [][Next]_Vars

=============================================================================
