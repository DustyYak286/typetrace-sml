(* @bug "5" @fix "[5]"
   @mistake "passes an element where a list is expected" *)
fun lastElem [x] = x
  | lastElem (_ :: xs) = lastElem xs
  | lastElem [] = raise Empty;
val v = lastElem 5;
