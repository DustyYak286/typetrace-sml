(* Mistake: comparing a real with an int literal. *)
(* error *)
fun isPositive (x : real) = x > 0;
fun isPositiveFixed (x : real) = x > 0.0;
(* error *)
val check = Real.fromInt 3 = 3.0;
(* error *)
val s = Int.toString 2.5;
