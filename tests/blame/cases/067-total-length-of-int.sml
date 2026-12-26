(* @bug "length x" @fix "x"
   @mistake "calls length on a list element" *)
fun total [] = 0
  | total (x :: xs) = length x + total xs;
val t = total [1, 2, 3];
