(* @bug "[]" @nth 2 @fix "0"
   @mistake "returns [] from the base case of a sum" *)
fun sum [] = []
  | sum (x :: xs) = x + sum xs;
