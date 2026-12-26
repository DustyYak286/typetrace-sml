(* where type on a type that sharing made one with another: the other spec
   prints as written, but it is the same type. *)
signature PAIR =
sig
  type left
  type right
  sharing type left = right
  val swap : left * left -> left * left
end;

signature INT_PAIR = PAIR where type left = int;

structure IntPair :> INT_PAIR =
struct
  type left = int
  type right = int
  fun swap (a, b) = (b, a)
end;
val three : IntPair.right = 3;
val swapped = IntPair.swap (1, 2);

structure Seen : INT_PAIR =
struct
  type left = int
  type right = int
  fun swap (a, b) = (b, a)
end;
val four : Seen.right = 4;

(* error: right must be left's type, int *)
structure Mixed : INT_PAIR =
struct
  type left = int
  type right = bool
  fun swap (a, b) = (b, a)
end;

functor Swapper (P : INT_PAIR) = struct val back : P.right = 0 end;
structure Back = Swapper (IntPair);

(* Both defined: SML/NJ accepts the signature, but no structure can match it. *)
signature BOTH = PAIR where type left = int where type right = string;

(* error: left and right must be the same type *)
structure Both :> BOTH =
struct
  type left = int
  type right = string
  fun swap (a, b) = (b, a)
end;

(* A parameter's defined types keep their names in the functor's body. *)
functor Label (X : sig type t = int val name : string end) =
struct
  val label : X.t * string = (0, X.name)
end;

(* A structure seen through a replication spec. *)
datatype suit = Hearts | Spades;
structure Cards :> sig datatype suit = datatype suit type card end =
struct
  datatype suit = datatype suit
  type card = int * suit
end;
structure Deck = Cards;
