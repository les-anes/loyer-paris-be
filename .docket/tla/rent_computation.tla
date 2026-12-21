---------------------------- MODULE rent_computation ----------------------------
(***************************************************************************)
(* Model of src/core/website.ts analyse +                                  *)
(* src/services/filters/encadrement-filter/filter-parent.ts find() +       *)
(* src/services/helpers/charges.ts getPriceExcludingCharges.               *)
(*                                                                         *)
(* Bug hypothesis 1 (filter-parent.find): picks HIGHEST maxPrice among     *)
(* matching results. For rent control, this makes isLegal EASIER to        *)
(* satisfy. Should pick LOWEST (most restrictive).                         *)
(*                                                                         *)
(* Bug hypothesis 2 (charges): when charges > price * 0.5 and hasCharges   *)
(* is FALSE, currentCharges = 0, silently dropping real charges.           *)
(***************************************************************************)

EXTENDS Integers, FiniteSets

(***************************************************************************)
(* Part 1: filter-parent.find() — which maxPrice is selected?              *)
(***************************************************************************)

(* find() reduce: prev.maxPrice > current.maxPrice ? prev : current
   This keeps the HIGHEST maxPrice. *)

(* Model: given a set of maxPrices, which one does find() pick? *)
(* We model this as: the selected price is the MAX of the set. *)
SelectedIsMax(prices) ==
  \A p \in prices : \A q \in prices : p >= q =>
    (CHOOSE s \in prices : \A r \in prices : s >= r) = p

(* The most restrictive would be the MIN. *)
(* INVARIANT: find() should pick the MIN (most restrictive), not the MAX. *)
(* We check: is the selected price equal to the min? *)

(***************************************************************************)
(* Part 2: getPriceExcludingCharges from charges.ts                        *)
(***************************************************************************)

(* Simplified model using integer arithmetic (percentages as integers).
   price and charges are in euros. hasCharges is boolean.
   charges = -1 models null. *)

(* defaultCharges = hasCharges ? price * 0.1 : 0
   We model 10% as price \div 10 (integer division for simplicity) *)
DefaultCharges(price, hasCharges) ==
  IF hasCharges THEN price \div 10 ELSE 0

(* currentCharges logic:
     if charges != null:
       if charges > price * 0.5: defaultCharges
       else: charges
     else: defaultCharges *)
CurrentCharges(price, charges, hasCharges) ==
  IF charges = -1
  THEN DefaultCharges(price, hasCharges)
  ELSE IF charges * 2 > price
  THEN DefaultCharges(price, hasCharges)
  ELSE charges

PriceExcludingCharges(price, charges, hasCharges) ==
  price - CurrentCharges(price, charges, hasCharges)

(***************************************************************************)
(* State machine                                                           *)
(***************************************************************************)

VARIABLES price, charges, hasCharges, priceSet

Prices == {100, 500, 1000, 2000}
ChargesValues == {-1, 0, 50, 100, 300, 600, 1500}
HasChargesValues == {TRUE, FALSE}

(* Sets of maxPrices that could match (from multiple zones/years) *)
PriceSets == {
  {20, 25},
  {30},
  {15, 20, 28},
  {10, 15, 20, 25, 30}
}

Init ==
  /\ price \in Prices
  /\ charges \in ChargesValues
  /\ hasCharges \in HasChargesValues
  /\ priceSet \in PriceSets

Next == UNCHANGED <<price, charges, hasCharges, priceSet>>

Spec == Init /\ [][Next]_<<price, charges, hasCharges, priceSet>>

(* ---- INVARIANTS ---- *)

(* INVARIANT 1: find() picks the MAX, not the MIN.
   When priceSet has more than one element, max /= min.
   This invariant checks: the selected price should be the MIN.
   It will be VIOLATED because find() picks the MAX. *)
MaxOfSet(S) == CHOOSE x \in S : \A y \in S : x >= y
MinOfSet(S) == CHOOSE x \in S : \A y \in S : x <= y

InvPickMostRestrictive ==
  priceSet # {} => MaxOfSet(priceSet) = MinOfSet(priceSet)

(* INVARIANT 2: priceExcludingCharges <= price *)
InvPriceExcludingLeqPrice ==
  PriceExcludingCharges(price, charges, hasCharges) <= price

(* INVARIANT 3: priceExcludingCharges >= 0 *)
InvPriceExcludingNonNegative ==
  PriceExcludingCharges(price, charges, hasCharges) >= 0

(* INVARIANT 4: when charges are invalid (> 50% of price) and hasCharges
   is FALSE, real charges are silently dropped to 0.
   priceExcludingCharges = price (no deduction at all).
   This invariant checks that SOME deduction happens. *)
InvInvalidChargesNotSilentlyDropped ==
  (charges # -1 /\ charges * 2 > price /\ hasCharges = FALSE) =>
    PriceExcludingCharges(price, charges, hasCharges) < price

=============================================================================
