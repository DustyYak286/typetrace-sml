(* Mistake: a type would have to contain itself (circularity). *)
(* error *)
fun f x = f;
(* error *)
fun g x = x x;
