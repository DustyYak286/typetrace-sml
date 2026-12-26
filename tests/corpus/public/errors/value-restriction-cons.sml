(* Mistake: an empty list in a ref, made without a type, gets a placeholder
   type, so ints cannot be added to it later. *)
val cell = ref [];
(* error *)
val first = 1 :: !cell;
