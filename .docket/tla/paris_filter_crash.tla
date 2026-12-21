---------------------------- MODULE paris_filter_crash ----------------------------
(***************************************************************************)
(* Model of src/services/filters/encadrement-filter/paris-filter.ts        *)
(* filterRents + isDistrictMatch + getParisZones + final .map().           *)
(*                                                                         *)
(* Bug: when districtsMatched is empty, getParisZones returns [].          *)
(* isDistrictMatch returns TRUE for all rents (zones?.length is 0 ->       *)
(* falsy -> true). Then the final .map() does:                             *)
(*   zones.find((z) => z.id_zone === rangeRent.id_zone).nom_quartier       *)
(* zones is [] -> find returns undefined -> .nom_quartier throws TypeError.*)
(***************************************************************************)

EXTENDS Integers, FiniteSets

(***************************************************************************)
(* Concrete data: 3 zones, 3 quartiers, 3 range rents.                     *)
(***************************************************************************)

(* QuartierZoneMap: id_quartier -> (id_zone, nom_quartier) *)
(* Q1 -> zone 1, Q2 -> zone 2, Q3 -> zone 3 *)
QuartierZone(idq) ==
  CASE idq = 1 -> [id_zone |-> 1, nom_quartier |-> "Q1"]
    [] idq = 2 -> [id_zone |-> 2, nom_quartier |-> "Q2"]
    [] idq = 3 -> [id_zone |-> 3, nom_quartier |-> "Q3"]

Quartiers == {1, 2, 3}
Zones == {1, 2, 3}

(* RangeRents: each has an id_zone *)
RangeRents == {[id_zone |-> z] : z \in Zones}

(* All possible district match sets: subsets of Quartiers *)
AllDistrictSets == SUBSET Quartiers

(* ---- getParisZones(districts) ---- *)
(* TS: if (!districtsMatched?.length) return []
        return QuartierZoneMap.filter(q => districts.includes(q.id_quartier)) *)
GetParisZones(districts) ==
  IF districts = {} THEN {}
  ELSE { QuartierZone(q) : q \in districts }

(* ---- isDistrictMatch (ParisFilter override) ---- *)
(* TS: zones?.length ? zones.some(z => z.id_zone === rangeRent.id_zone) : true *)
IsDistrictMatch(districts, rangeRent) ==
  LET zones == GetParisZones(districts)
  IN IF zones = {} THEN TRUE
     ELSE \E z \in zones : z.id_zone = rangeRent.id_zone

PassingRents(districts) ==
  { r \in RangeRents : IsDistrictMatch(districts, r) }

(* ---- The final .map() crash condition ---- *)
MapWouldCrash(districts) ==
  LET zones == GetParisZones(districts)
      passing == PassingRents(districts)
  IN \E r \in passing : ~(\E z \in zones : z.id_zone = r.id_zone)

(***************************************************************************)
(* State machine: explore all district-match scenarios.                    *)
(***************************************************************************)

VARIABLES districts

Init == districts \in AllDistrictSets
Next == UNCHANGED districts
Spec == Init /\ [][Next]_districts

(* INVARIANT: the final .map() never crashes. *)
InvNoCrash == ~MapWouldCrash(districts)

=============================================================================
