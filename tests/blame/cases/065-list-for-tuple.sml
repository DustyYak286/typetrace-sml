(* @bug "[1, 2]" @fix "(1, 2)"
   @mistake "passes a list where a pair is expected" *)
fun sumPair (a, b) = a + b;
val s = sumPair [1, 2];
