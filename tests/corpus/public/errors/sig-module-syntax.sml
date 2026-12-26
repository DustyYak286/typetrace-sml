(* Mistakes with SML/NJ's module syntax: withtype in a datatype spec, and
   functors declared inside structures. *)

(* A withtype abbreviation in a spec is a definition: the structure's type
   must be the same. *)
signature WRAP = sig datatype t = C of u withtype u = int and v = bool end;
(* error *)
structure Bad : WRAP = struct datatype t = C of int type u = int type v = int end;
structure Good : WRAP = struct datatype t = C of int type u = int type v = bool end;

(* Equality goes through the abbreviation: real list does not admit it. *)
signature REALS = sig datatype t = R of u withtype u = real list end;
structure Reals :> REALS = struct datatype t = R of real list type u = real list end;
(* error *)
val same = Reals.R [] = Reals.R [];

(* A signature hides a functor its structure declares. *)
structure Make = struct functor Id (X : sig end) = X val version = 1 end;
structure Hidden : sig val version : int end = Make;
(* error *)
structure Gone = Hidden.Id (struct end);
structure Kept = Make.Id (struct end);

(* The functor must exist in the structure named. *)
(* error *)
structure Nowhere = Make.Idd (struct end);
(* error *)
structure NoStructure = Maker.Id (struct end);

(* After Outer is applied, Inner's parameter wants the argument's type. *)
functor Outer (X : sig type t end) =
struct
  functor Inner (Y : sig val y : X.t end) = struct val z = [Y.y] end
end;
structure Strings = Outer (struct type t = string end);
(* error *)
structure Wrong = Strings.Inner (struct val y = 1 end);
structure Right = Strings.Inner (struct val y = "one" end);

(* Each application of Outer2 makes a new datatype d, Inner's too. *)
functor Outer2 (X : sig end) =
struct
  datatype d = D
  functor Inner (Y : sig end) = struct val v = D end
end;
structure A1 = Outer2 (struct end);
structure A2 = Outer2 (struct end);
structure B1 = A1.Inner (struct end);
(* error *)
val mixed = [B1.v, A2.D];
val same = [B1.v, A1.D];
