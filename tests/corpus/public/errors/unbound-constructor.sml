(* Mistake: using a constructor that was never declared. *)
datatype color = Red | Green;
(* error *)
val b = Blue;
(* error *)
fun isRed Red = true
  | isRed (Purple x) = false;
