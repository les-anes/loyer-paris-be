---------------------------- MODULE year_built_ranges ----------------------------
(***************************************************************************)
(* Model of src/services/helpers/year-built.ts getDateRangeFromYearBuilt  *)
(* + filter-parent.ts isYearBuiltMatch downstream effect.                  *)
(*                                                                         *)
(* Bug hypothesis: range check uses strict lower bound (lo < yb) but       *)
(* inclusive upper bound (hi >= yb). Boundary years 1946, 1971 (1990      *)
(* variant) and 1991 (2005 variant) match NO range. When no range         *)
(* matches, getDateRangeFromYearBuilt returns [] and isYearBuiltMatch      *)
(* returns TRUE for ALL encadrement items (dateRange?.length is 0 ->       *)
(* falsy -> true), effectively disabling the year filter.                  *)
(***************************************************************************)

EXTENDS Integers, FiniteSets

Null == -1

(* YearMatchesRange mirrors the TS code exactly:
     if (lo === null) return yb < hi
     else if (hi === null) return yb > lo
     else return lo < yb && hi >= yb
   Lower bound STRICT (<), upper bound INCLUSIVE (>=). *)
YearMatchesRange(yb, lo, hi) ==
  IF lo = Null THEN yb < hi
  ELSE IF hi = Null THEN yb > lo
  ELSE lo < yb /\ hi >= yb

(* Ranges for DATE_RANGE_END_IN_1990, as individual definitions *)
R1990_1_lo == Null   R1990_1_hi == 1946
R1990_2_lo == 1946   R1990_2_hi == 1970
R1990_3_lo == 1971   R1990_3_hi == 1990
R1990_4_lo == 1990   R1990_4_hi == Null

(* Ranges for DATE_RANGE_END_IN_2005 *)
R2005_1_lo == Null   R2005_1_hi == 1946
R2005_2_lo == 1946   R2005_2_hi == 1970
R2005_3_lo == 1971   R2005_3_hi == 1990
R2005_4_lo == 1991   R2005_4_hi == 2005
R2005_5_lo == 2005   R2005_5_hi == Null

(* Count how many ranges match a given year (1990 variant) *)
MatchCount1990(yb) ==
  (IF YearMatchesRange(yb, R1990_1_lo, R1990_1_hi) THEN 1 ELSE 0) +
  (IF YearMatchesRange(yb, R1990_2_lo, R1990_2_hi) THEN 1 ELSE 0) +
  (IF YearMatchesRange(yb, R1990_3_lo, R1990_3_hi) THEN 1 ELSE 0) +
  (IF YearMatchesRange(yb, R1990_4_lo, R1990_4_hi) THEN 1 ELSE 0)

MatchCount2005(yb) ==
  (IF YearMatchesRange(yb, R2005_1_lo, R2005_1_hi) THEN 1 ELSE 0) +
  (IF YearMatchesRange(yb, R2005_2_lo, R2005_2_hi) THEN 1 ELSE 0) +
  (IF YearMatchesRange(yb, R2005_3_lo, R2005_3_hi) THEN 1 ELSE 0) +
  (IF YearMatchesRange(yb, R2005_4_lo, R2005_4_hi) THEN 1 ELSE 0) +
  (IF YearMatchesRange(yb, R2005_5_lo, R2005_5_hi) THEN 1 ELSE 0)

(* Downstream: isYearBuiltMatch from filter-parent.ts.
   When MatchCount = 0, dateRange = [] and dateRange?.length is falsy,
   so isYearBuiltMatch returns TRUE for ALL items (filter disabled). *)
FilterDisabled(yb) == MatchCount1990(yb) = 0

(***************************************************************************)
(* State machine: TLC explores each candidate year.                        *)
(***************************************************************************)

VARIABLES year

Years == 1900..2030

Init == year \in Years
Next == UNCHANGED year
Spec == Init /\ [][Next]_year

(* INVARIANT 1: every year matches at least one range (1990 variant) *)
InvNoGap1990 == MatchCount1990(year) >= 1

(* INVARIANT 2: every year matches at least one range (2005 variant) *)
InvNoGap2005 == MatchCount2005(year) >= 1

(* INVARIANT 3: no year matches more than one range *)
InvNoOverlap == MatchCount1990(year) <= 1

(* INVARIANT 4: the year filter is never disabled *)
InvFilterActive == ~FilterDisabled(year)

=============================================================================
