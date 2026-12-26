(* Equality aliases in earlier declarations and local bindings still produce polyEqual. *)
val eq = op =;
val alias = eq;
fun same xs = alias (xs, xs);
fun localSame x = let val localEq = op = val second = localEq in second (x, x) end;
