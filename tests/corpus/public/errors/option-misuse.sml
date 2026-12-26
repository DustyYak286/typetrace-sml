(* Mistake: using an option as if it were the value inside it. *)
fun safeDiv (_, 0) = NONE
  | safeDiv (a, b) = SOME (a div b);
(* error *)
val x = safeDiv (10, 2) + 1;
val xFixed = valOf (safeDiv (10, 2)) + 1;
(* error *)
fun double opt = case opt of SOME n => SOME (n * 2) | NONE => 0;
(* error *)
val wrapped : int option = 5;
