(* @bug "countdown n - 1" @fix "countdown (n - 1)"
   @mistake "forgets parentheses around n - 1 in a recursive call" *)
fun countdown n = if n < 0 then [] else n :: countdown n - 1;
