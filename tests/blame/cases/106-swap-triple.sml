(* @bug "(1, 2, 3)" @fix "(1, 2)"
   @mistake "passes a triple to a function on pairs" *)
fun swap (x, y) = (y, x);
val s = swap (1, 2, 3);
