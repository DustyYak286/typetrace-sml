(* @bug "x" @nth 3 @fix "SOME x"
   @mistake "forgets SOME in an option-returning function" *)
fun findEven [] = NONE
  | findEven (x :: xs) = if x mod 2 = 0 then x else findEven xs;
