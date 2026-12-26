(* @bug "SOME x + 1" @fix "SOME (x + 1)"
   @mistake "forgets parentheses around the argument of SOME" *)
fun incOpt x = SOME x + 1;
