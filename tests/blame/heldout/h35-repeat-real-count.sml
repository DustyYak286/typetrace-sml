(* @bug "2.0" @fix "2"
   @mistake "passes a real where an int is expected" *)
fun repeatStr (s, n) = if n = 0 then "" else s ^ repeatStr (s, n - 1);
val r = repeatStr ("ab", 2.0);
