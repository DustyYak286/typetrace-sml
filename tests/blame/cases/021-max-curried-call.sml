(* @bug "max x (maxList xs)" @fix "max (x, maxList xs)"
   @mistake "calls a tupled function with curried arguments" *)
fun max (x, y) = if x > y then x else y;
fun maxList [] = 0
  | maxList (x :: xs) = max x (maxList xs);
