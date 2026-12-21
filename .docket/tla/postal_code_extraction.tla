---------------------------- MODULE postal_code_extraction ----------------------------
(***************************************************************************)
(* Model of src/services/diggers/postal-code-service.ts                    *)
(* startOfPostalCodeFromText regex matching.                               *)
(*                                                                         *)
(* Bug hypothesis: the regex `${prefix}[0-9]{3}` (e.g. /75[0-9]{3}/gi)    *)
(* can match INSIDE a longer digit sequence. "175001" matches "75001"      *)
(* at index 1. The first match is taken, extracting a wrong postal code.   *)
(***************************************************************************)

EXTENDS Integers, Sequences

(***************************************************************************)
(* Model: text as a sequence of digits. The regex looks for prefix+3digits *)
(* anywhere in the sequence. The bug: it can match starting at a position  *)
(* where the preceding character is also a digit (embedded in longer num). *)
(***************************************************************************)

VARIABLES textSeq, prefix1, prefix2

(* textSeq is a sequence of digits 0-9, length 5-8 *)
Digit == 0..9

(* All sequences of length 5 to 8 over digits — too many. *
   Instead, we model specific interesting cases as a finite set. *)

(* We model the text as a fixed set of test sequences *)
TestTexts == {
  <<1, 7, 5, 0, 0, 1>>,           \* "175001" — 75001 embedded at index 2
  <<7, 5, 0, 0, 1>>,              \* "75001" — exact match at index 1
  <<0, 6, 1, 2, 3, 4, 5, 6>>,     \* "06123456" — phone number
  <<1, 2, 7, 5, 0, 0, 2>>,        \* "1275002" — 75002 embedded at index 3
  <<7, 5, 0, 0, 1, 7, 5, 0, 0, 2>> \* "7500175002" — two codes concatenated
}

Prefixes == { <<7, 5>>, <<6, 9>>, <<1, 3>> }

Init ==
  /\ textSeq \in TestTexts
  /\ prefix1 \in 0..9
  /\ prefix2 \in 0..9

Next == UNCHANGED <<textSeq, prefix1, prefix2>>

Spec == Init /\ [][Next]_<<textSeq, prefix1, prefix2>>

(* Check if the pattern prefix1,prefix2,d,d,d matches at position i
   (1-based) AND the character at i-1 is also a digit (embedded). *)
IsDigit(x) == x \in 0..9

EmbeddedMatch(text, p1, p2, i) ==
  /\ i > 1
  /\ i + 4 <= Len(text)
  /\ text[i] = p1
  /\ text[i+1] = p2
  /\ IsDigit(text[i+2])
  /\ IsDigit(text[i+3])
  /\ IsDigit(text[i+4])
  /\ IsDigit(text[i-1])  \* preceding char is a digit — embedded!

(* INVARIANT: no match should be embedded inside a longer digit sequence. *)
InvNoEmbeddedMatch ==
  ~(\E i \in 1..Len(textSeq) : EmbeddedMatch(textSeq, prefix1, prefix2, i))

=============================================================================
