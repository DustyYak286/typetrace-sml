(* @bug "addToEnd x ys" @fix "addToEnd (x, ys)"
   @mistake "recursive call curried, definition tupled" *)
fun addToEnd (x, []) = [x]
  | addToEnd (x, y :: ys) = y :: addToEnd x ys;
