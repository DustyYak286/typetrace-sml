(* @bug "x div y" @fix "SOME (x div y)"
   @mistake "forgets SOME in an option-returning function" *)
fun safeDiv (x, y) = if y = 0 then NONE else x div y;
