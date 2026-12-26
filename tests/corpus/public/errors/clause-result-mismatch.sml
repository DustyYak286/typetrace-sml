(* Mistake: two clauses of one function return different types. *)
(* error *)
fun f 0 = "zero"
  | f n = n - 1;
