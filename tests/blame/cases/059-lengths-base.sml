(* @bug "0" @fix "[]"
   @mistake "returns 0 from the base case of a list-producing function" *)
fun lengths [] = 0
  | lengths (l :: ls) = length l :: lengths ls;
