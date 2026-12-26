(* Mistake: a structure name that does not exist or is misspelled. *)
(* error *)
val n = Integer.toString 3;
(* error *)
val l = Lists.length [1];
val ok = List.length [1];
(* error *)
val s = Strng.size "x";
