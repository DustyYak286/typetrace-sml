(* Mistake: giving a type constructor the wrong number of type arguments. *)
(* error *)
val xs : list = [];
(* error *)
val p : (int, string) option = NONE;
datatype ('a, 'b) pair = Pair of 'a * 'b;
(* error *)
fun first (Pair (a, _) : int pair) = a;
