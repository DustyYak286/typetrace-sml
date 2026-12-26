(* Mistake: print takes a string, not an int. *)
(* error *)
val _ = print 42;
val _ = print (Int.toString 42 ^ "\n");
(* error *)
fun show n = print (n ^ "\n") before print (Int.toString n);
