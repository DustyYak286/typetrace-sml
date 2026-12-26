(* @bug "length xs" @nth 2 @fix "Int.toString (length xs)"
   @mistake "joins an int into a string without converting it" *)
fun avg xs = Int.toString (foldl (op +) 0 xs div length xs) ^ " out of " ^ length xs;
