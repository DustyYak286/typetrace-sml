(* @bug "(x, xs)" @fix "(x :: xs)"
   @mistake "writes a tuple pattern where a cons pattern is meant" *)
fun len [] = 0
  | len (x, xs) = 1 + len xs;
