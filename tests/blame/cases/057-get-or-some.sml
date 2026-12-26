(* @bug "SOME x" @nth 2 @fix "x"
   @mistake "returns an option from one clause, a value from the other" *)
fun getOr (NONE, d : int) = d
  | getOr (SOME x, d) = SOME x;
