(* @bug "SOME x" @nth 2 @fix "x"
   @mistake "adds to an option instead of its value" *)
fun sumOpt NONE = 0
  | sumOpt (SOME x) = SOME x + 1;
