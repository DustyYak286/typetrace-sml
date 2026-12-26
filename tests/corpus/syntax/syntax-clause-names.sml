(* Mistake: the clauses of one fun use different names. *)
(* error *)
fun len [] = 0
  | length (_ :: xs) = 1 + len xs;
fun lenFixed [] = 0
  | lenFixed (_ :: xs) = 1 + lenFixed xs;
