(* @bug "zip xs ys" @fix "zip (xs, ys)"
   @mistake "recursive call curried, definition tupled" *)
fun zip ([], _) = []
  | zip (_, []) = []
  | zip (x :: xs, y :: ys) = (x, y) :: zip xs ys;
