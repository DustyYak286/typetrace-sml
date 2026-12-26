(* Mistake: the condition of an if is not a bool. *)
(* error *)
fun isOdd n = if n mod 2 then true else false;
(* error *)
fun nonEmpty xs = if length xs then true else false;
fun nonEmptyFixed xs = if null xs then false else true;
