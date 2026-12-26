(* Mistake: the clauses of a function take arguments of different types. *)
(* error *)
fun describe 0 = "zero"
  | describe [] = "empty";
(* error *)
fun size' (x, y) = 2
  | size' x = 1;
