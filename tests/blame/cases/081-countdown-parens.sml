(* @bug "countdown n - 1" @fix "countdown (n - 1)"
   @mistake "forgets parentheses around n - 1 in a recursive call" *)
fun countdown 0 = []
  | countdown n = n :: countdown n - 1;
