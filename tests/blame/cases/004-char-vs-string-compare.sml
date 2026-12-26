(* @bug "\"a\"" @fix "#\"a\""
   @mistake "compares a char with a one-letter string" *)
fun firstIsA s = String.sub (s, 0) = "a";
