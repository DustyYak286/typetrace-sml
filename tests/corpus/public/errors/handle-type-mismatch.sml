(* Mistake: a handler returns a different type than the expression it protects. *)
(* error *)
fun safeDiv (a, b) = a div b handle Div => "division by zero";
fun safeDivFixed (a, b) = SOME (a div b) handle Div => NONE;
(* error *)
val h = hd [1, 2] handle Empty => "empty";
