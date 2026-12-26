(* @bug "\"a\"" @fix "#\"a\""
   @mistake "passes a string where a char is expected" *)
fun countChars (s, c) = length (List.filter (fn x => x = c) (explode s));
val n = countChars ("banana", "a");
