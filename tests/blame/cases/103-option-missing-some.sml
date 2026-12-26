(* @bug "2 * x" @fix "SOME (2 * x)"
   @mistake "forgets SOME in one clause" *)
fun double NONE = NONE
  | double (SOME x) = 2 * x;
