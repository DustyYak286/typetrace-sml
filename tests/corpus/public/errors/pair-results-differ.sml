(* Mistake: clauses that return pairs whose second components differ. *)
(* error *)
fun lookup 0 = (0, "zero")
  | lookup n = (n, n > 0);
(* error *)
fun pick b = if b then (1, true) else (1, "no");
