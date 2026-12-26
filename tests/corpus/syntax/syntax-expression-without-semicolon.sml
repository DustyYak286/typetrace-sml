(* Mistake: a top-level expression needs a ; before the next declaration.
   Without it SML/NJ reads on into `val` and rejects both lines. *)
fun double (x : int) : int = 2 * x;

(* error *)
double 21
val y = double 5;

(* Fixed: end the expression with ;. *)
double 21;
val yFixed = double 5;
