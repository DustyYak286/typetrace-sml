(* @bug "Int.toString" @fix "Real.toString"
   @mistake "uses Int.toString on reals" *)
val strs = map Int.toString [1.5, 2.5];
