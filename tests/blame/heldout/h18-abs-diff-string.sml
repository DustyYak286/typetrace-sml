(* @bug "\"3\"" @fix "3"
   @mistake "passes a string where an int is expected" *)
fun absDiff (a, b) = if a > b then a - b else b - a;
val d = absDiff (5, "3");
