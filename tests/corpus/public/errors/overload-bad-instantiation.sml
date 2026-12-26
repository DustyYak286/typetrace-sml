(* Mistake: using + or a number where the type cannot be a number. SML/NJ
   reports it where the two types meet. *)
(* error *)
val total = foldl (fn x => fn acc => x + acc) 0 [1, 2, 3];
(* error *)
fun double (p : int * int) = p + p;
(* error *)
fun sumBoth (xs : int list) = xs + xs;
(* error *)
val label = 7 : string;
