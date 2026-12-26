(* @bug "revHelper xs []" @fix "revHelper (xs, [])"
   @mistake "calls a tupled helper with curried arguments" *)
fun revHelper ([], acc) = acc
  | revHelper (x :: xs, acc) = revHelper (xs, x :: acc);
fun reverse xs = revHelper xs [];
