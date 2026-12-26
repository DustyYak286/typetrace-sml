(* Mistake: using / (real division) on ints; div is integer division. *)
(* error *)
fun half (n : int) = n / 2;
fun halfInt n = n div 2;
(* error *)
val avg = (3 + 4) / 2;
