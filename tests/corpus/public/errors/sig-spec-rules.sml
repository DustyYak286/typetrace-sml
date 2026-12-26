(* Rules for specs that SML/NJ checks when it elaborates a signature. *)

(* A datatype spec admits equality only when everything its constructors
   carry does, type arguments included: real list and (int -> int) option
   do not, so = cannot compare these values. *)
signature REALS = sig datatype t = C of real list end;
structure Reals :> REALS = struct datatype t = C of real list end;
(* error *)
val sameReals = Reals.C [] = Reals.C [];

signature FUNS = sig datatype t = F of (int -> int) option end;
structure Funs :> FUNS = struct datatype t = F of (int -> int) option end;
(* error *)
val sameFuns = Funs.F NONE = Funs.F NONE;

(* Inside a functor, eqOnly asks for an equality type without calling =. *)
fun eqOnly (x : ''a) = x;

signature ABSTRACT = sig type u datatype t = C of u list end;
(* error *)
functor Compare (X : ABSTRACT) = struct val same = eqOnly (X.C []) end;

signature EQ = sig eqtype e datatype t = C of e list * e option end;
functor CompareEq (X : EQ) = struct val same = eqOnly (X.C ([], NONE)) end;

signature TREE = sig datatype 'a tree = Leaf | Node of 'a tree list * 'a end;
functor CompareTree (X : TREE) = struct val same = eqOnly (X.Node ([], 1)) end;

(* Each parameter of a type needs its own name. *)
(* error *)
signature PAIR = sig type ('a, 'a) pair end;
(* error *)
signature PAIRS = sig type ('b, 'a, 'b, 'a) pairs end;
(* error *)
signature EQPAIR = sig eqtype (''a, ''a) pair end;
(* error *)
signature DATAPAIR = sig datatype ('a, 'a) t = C of 'a and ('b, 'b) u = D end;
(* error *)
signature WHEREPAIR = sig type ('a, 'b) t end where type ('a, 'a) t = 'a;

(* A replicated datatype also specifies its constructors. *)
datatype color = Red | Green;
(* error *)
signature COLORS = sig val Red : int datatype color = datatype color end;
(* error *)
signature COLORS2 = sig datatype color = datatype color exception Green end;
signature COLORS3 = sig datatype color = datatype color end;
(* error *)
signature COLORS4 = sig include COLORS3 val Red : int end;

(* Constructor names a datatype spec may not use; values and exceptions may. *)
(* error *)
signature BOOLS = sig datatype t = true | false end;
(* error *)
signature LISTS = sig datatype t = A and u = ref | nil | it end;
signature NAMES = sig val true : int val it : int exception nil exception ref end;

(* Each constructor and each datatype of a spec needs its own name. *)
(* error *)
signature REPEATS = sig datatype t = A | B | B | A end;
(* error *)
signature TWICE = sig datatype t = A | B and u = B | C end;
(* error *)
signature SAMETYPE = sig datatype t = A and t = B end;
(* error *)
signature MIXED = sig val A : int datatype t = A | A and u = A end;
signature FINE = sig datatype t = A | B and u = C | D end;
