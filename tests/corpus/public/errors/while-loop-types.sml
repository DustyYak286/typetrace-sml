(* Mistake: a while condition that is not a bool, or a loop used as a value. *)
val i = ref 0;
(* error *)
val _ = while !i do i := !i + 1;
(* error *)
fun countTo n : int = while !i < n do i := !i + 1;
val _ = while !i < 10 do i := !i + 1;
