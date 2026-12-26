(* Mistake: using a name that was never defined (or is misspelled). *)
(* error *)
fun total xs = sum xs + 1;
(* error *)
fun len [] = 0
  | len (x :: xs) = 1 + lenght xs;
