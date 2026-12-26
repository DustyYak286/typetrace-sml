(* Mistake: SML/NJ strings hold characters 0 to 255, so an escape for a
   larger character is an error. *)
val fine = "caf\u00E9 \255";
(* error *)
val tooLargeU = "\u0100";
(* error *)
val tooLargeDecimal = "\256";
(* error *)
val tooLargeChar = #"\u1234";
val e = #"\u00e9";
