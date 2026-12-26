(* @bug "f f x" @fix "f (f x)"
   @mistake "forgets parentheses: f f x applies f to itself" *)
fun twice f x = f f x;
