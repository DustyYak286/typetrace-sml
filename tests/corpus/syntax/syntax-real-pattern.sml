(* Mistake: a real constant in a pattern; reals cannot be compared with =, so SML has none. *)
(* error *)
val f = fn 1.0 => 1 | _ => 2;
val f2 = fn x => if Real.== (x, 1.0) then 1 else 2;
(* error *)
fun g 1.0 = 1 | g _ = 2;
(* error *)
val (x, 1.0) = (1, 1.0);
(* error *)
val SOME 1.0 = SOME 1.0;
(* error *)
fun h x = let val 1.0 = x in 0 end;
(* error *)
val k = 1 handle Fail 1.0 => 2;
