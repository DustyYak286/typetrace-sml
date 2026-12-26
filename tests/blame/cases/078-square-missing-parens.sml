(* @bug "square square 3" @fix "square (square 3)"
   @mistake "forgets parentheses around a nested call" *)
fun square x = x * x;
val y = square square 3;
