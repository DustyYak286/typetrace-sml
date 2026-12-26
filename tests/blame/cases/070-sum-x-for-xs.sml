(* @bug "x" @nth 3 @fix "xs"
   @mistake "recurses on the head x instead of the tail xs" *)
fun sum [] = 0
  | sum (x :: xs) = x + sum x;
