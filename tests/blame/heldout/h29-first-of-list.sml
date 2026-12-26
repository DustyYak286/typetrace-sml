(* @bug "[1, 2]" @fix "(1, 2)"
   @mistake "passes a list where a pair is expected" *)
fun first (x, _) = x;
val f = first [1, 2];
