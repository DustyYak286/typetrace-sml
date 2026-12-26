(* @bug "x" @nth 2 @fix "SOME x"
   @mistake "forgets SOME in an option-returning function" *)
fun safeHd ([] : int list) = NONE
  | safeHd (x :: _) = x;
