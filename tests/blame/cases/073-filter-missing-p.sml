(* @bug "filter xs" @fix "filter p xs"
   @mistake "forgets to pass the predicate along in the recursive call" *)
fun filter p [] = []
  | filter p (x :: xs) = if p x then x :: filter xs else filter p xs;
