(* @bug "pow b (e - 1)" @fix "pow (b, e - 1)"
   @mistake "recursive call curried, definition tupled" *)
fun pow (b, 0) = 1
  | pow (b, e) = b * pow b (e - 1);
