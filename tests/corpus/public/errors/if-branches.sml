(* Mistake: the then and else branches of an if have different types. *)
(* error *)
fun sign n = if n < 0 then "negative" else n;
