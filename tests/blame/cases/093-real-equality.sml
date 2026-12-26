(* @bug "x = 0.0" @fix "Real.== (x, 0.0)"
   @mistake "compares reals with =" *)
fun isZero (x : real) = x = 0.0;
