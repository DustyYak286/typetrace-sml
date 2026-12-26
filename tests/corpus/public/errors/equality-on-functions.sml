(* Mistake: comparing functions with =; function types are not equality types. *)
fun same (f, g) = f = g;
(* error *)
val t = same (fn x => x, fn x => x);
(* error *)
val isInc = (fn x => x + 1) = (fn y => y + 1);
fun sameAt (f, g, x) = f x = g x;
