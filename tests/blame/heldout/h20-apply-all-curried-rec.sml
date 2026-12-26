(* @bug "applyAll f xs" @fix "applyAll (f, xs)"
   @mistake "recursive call curried, definition tupled" *)
fun applyAll (f, []) = []
  | applyAll (f, x :: xs) = f x :: applyAll f xs;
