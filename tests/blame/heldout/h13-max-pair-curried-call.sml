(* @bug "maxPair 3 7" @fix "maxPair (3, 7)"
   @mistake "calls a tupled function with curried arguments" *)
fun maxPair (a, b) = if a > b then a else b;
val m = maxPair 3 7;
