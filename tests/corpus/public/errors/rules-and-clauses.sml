(* Mistake: the rules of a fn or the clauses of a fun match different types of argument. *)
(* error *)
val f = fn 1 => 0 | true => 1;
val f2 = fn 1 => 0 | _ => 1;
(* error *)
fun g 0 y = y | g true y = y;
(* error *)
fun h 0 y = y + 1 | h true y = y;
(* error *)
fun k (SOME x) y = x | k 0 y = y;
fun k2 (SOME x) y = x | k2 NONE y = y;
(* error *)
fun l [] = 0 | l (SOME x) = 1;
(* error *)
val ys : int list = [true];
(* error *)
val w = 0w1 div 2.0;
val w2 = 0w1 div 0w2;
(* error *)
fun m x = op - (1, x) ^ "a";
fun m2 x = Int.toString (op - (1, x)) ^ "a";
