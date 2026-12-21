---------------------------- MODULE geocoder_retry ----------------------------
(***************************************************************************)
(* Model of src/core/geocoder.ts Geocoder.complete retry state machine.    *)
(*                                                                         *)
(* Contract (ADR-0003):                                                    *)
(* - HTTP 200 + status!=OK (UpstreamTransient) -> retry up to 4x           *)
(* - HTTP 5xx (except 504) -> retry up to 4x                               *)
(* - HTTP 504 -> immediate failure, NO retry                               *)
(* - ResponseDrift (unreadable shape) -> immediate failure, NO retry       *)
(* - After retries exhausted -> GeocoderUnavailable                        *)
(* - Never returns [] on error (fail closed)                               *)
(***************************************************************************)

EXTENDS Integers, FiniteSets

CONSTANTS MaxRetries

(* Error types that can occur on an attempt *)
AttemptOutcome == { "Success", "UpstreamTransient", "ResponseDrift", "Http5xx", "Http504", "NetworkError" }

(* Should this error be retried? Mirrors TS: statusOf(e) !== 504 && !isDrift(e) *)
ShouldRetry(err) ==
  /\ err # "Http504"
  /\ err # "ResponseDrift"

(***************************************************************************)
(* State machine                                                           *)
(***************************************************************************)

VARIABLES attempt, lastError, result, retryCount

Vars == <<attempt, lastError, result, retryCount>>

Init ==
  /\ attempt = 0
  /\ lastError = "None"
  /\ result = "pending"
  /\ retryCount = 0

DoAttempt(outcome) ==
  /\ result = "pending"
  /\ IF outcome = "Success"
     THEN /\ result' = "items"
          /\ lastError' = "None"
          /\ UNCHANGED <<attempt, retryCount>>
     ELSE
       IF ShouldRetry(outcome) /\ retryCount < MaxRetries
       THEN /\ attempt' = attempt + 1
            /\ retryCount' = retryCount + 1
            /\ lastError' = outcome
            /\ UNCHANGED result
       ELSE /\ result' = "unavailable"
            /\ lastError' = outcome
            /\ UNCHANGED <<attempt, retryCount>>

Next ==
  IF result = "pending"
  THEN \E outcome \in AttemptOutcome : DoAttempt(outcome)
  ELSE UNCHANGED Vars

Spec == Init /\ [][Next]_Vars

(* ---- INVARIANTS ---- *)

(* ResponseDrift is never retried: when it occurs, result immediately
   becomes "unavailable" (never stays "pending" for another attempt) *)
InvNoRetryOnDrift ==
  lastError = "ResponseDrift" => result = "unavailable"

(* HTTP 504 is never retried *)
InvNoRetryOn504 ==
  lastError = "Http504" => result = "unavailable"

(* Fail closed: never returns "empty" ([]) on error *)
InvFailClosed ==
  (lastError # "None" /\ result # "pending") => result = "unavailable"

(* Retry count bounded *)
InvRetryBounded == retryCount <= MaxRetries

=============================================================================
