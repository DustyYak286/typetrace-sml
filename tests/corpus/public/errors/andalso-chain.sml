(* Mistake: an operand that is not a bool in a chain of andalso or orelse.
   A chain groups to the right, so the mistake sits in its last link. *)
(* error *)
val x = true andalso false andalso 1;
(* error *)
val y = false orelse true orelse "no";
val z = true andalso (false orelse true) andalso not false;
