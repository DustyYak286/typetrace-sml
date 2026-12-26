(* @bug "map' xs" @fix "map' f xs"
   @mistake "forgets to pass the function along in the recursive call" *)
fun map' f [] = []
  | map' f (x :: xs) = f x :: map' xs;
