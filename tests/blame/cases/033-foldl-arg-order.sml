(* @bug "xs 0" @fix "0 xs"
   @mistake "passes the list before the start value to foldl" *)
fun sum xs = foldl (op +) xs 0;
