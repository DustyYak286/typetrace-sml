(* @bug "x" @nth 2 @fix "xs"
   @mistake "recurses on the head x instead of the tail xs" *)
fun len [] = 0
  | len (x :: xs) = 1 + len x;
