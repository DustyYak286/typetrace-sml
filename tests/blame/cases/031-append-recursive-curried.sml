(* @bug "append xs ys" @fix "append (xs, ys)"
   @mistake "recursive call curried, definition tupled" *)
fun append ([], ys) = ys
  | append (x :: xs, ys) = x :: append xs ys;
