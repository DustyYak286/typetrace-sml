(* @bug "(x, y, z)" @fix "(x, y)"
   @mistake "binds a pair with a triple pattern" *)
fun swapPair (a, b) = (b, a);
val (x, y, z) = swapPair (1, 2);
