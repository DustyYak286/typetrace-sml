(* Mistake: ?.X1 and ?.X2 are different placeholder types, and neither
   admits equality. *)
val u = (ref [], ref NONE);
(* error *)
val w = (#1 u) := (case !(#2 u) of SOME x => [x] | NONE => []);
val r = ref [];
val s = ref [];
(* error *)
val b = (!r) = (!s);
