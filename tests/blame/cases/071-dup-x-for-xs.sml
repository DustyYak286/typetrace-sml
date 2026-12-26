(* @bug "x" @nth 4 @fix "xs"
   @mistake "recurses on the head x instead of the tail xs" *)
fun dup [] = []
  | dup (x :: xs) = x :: x :: dup x;
