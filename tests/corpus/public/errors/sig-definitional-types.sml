(* Mistake: a structure defines a type differently from the signature's
   type t = ... spec (here code is string where the signature says int).
   SML/NJ reports that type; a definition built on it (line) then stands
   for the structure's own type, and values are still compared with it. *)
signature LEDGER = sig
  type code = int
  type 'a line = 'a * code
  type 'a ledger
  val blank : 'a ledger
  val add : 'a ledger -> 'a line -> 'a ledger
  val newest : 'a ledger -> code option
end;

(* error *)
structure ByName : LEDGER = struct
  type code = string
  type 'a line = 'a * code
  type 'a ledger = 'a line list
  val blank = []
  fun add l e = e :: l
  fun newest l = case l of [] => NONE | (_, c) :: _ => SOME c
end;

(* error *)
structure Loose : LEDGER = struct
  type code = string
  type 'a line = 'a * code
  type 'a ledger = 'a list
  val blank = []
  fun add l e = e :: l
  fun newest _ = NONE
end;

structure ByNumber : LEDGER = struct
  type code = int
  type 'a line = 'a * code
  type 'a ledger = 'a line list
  val blank = []
  fun add l e = e :: l
  fun newest l = case l of [] => NONE | (_, c) :: _ => SOME c
end;
