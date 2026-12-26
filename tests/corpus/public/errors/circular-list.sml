(* Mistake: a recursive call on the wrong thing makes a type contain itself. *)
(* error *)
fun len [] = 0
  | len (x :: xs) = 1 + len x;
(* error *)
fun flatten [] = []
  | flatten (x :: xs) = x :: flatten x;
