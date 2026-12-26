(* @bug "print Int.toString n" @fix "print (Int.toString n)"
   @mistake "forgets parentheses around a nested call" *)
fun show n = print Int.toString n;
