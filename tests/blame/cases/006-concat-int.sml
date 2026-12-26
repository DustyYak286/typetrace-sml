(* @bug "n" @nth 2 @fix "Int.toString n"
   @mistake "joins an int into a string without converting it" *)
fun report (n : int) = print ("total: " ^ n ^ "\n");
