(* @bug "xs 0" @fix "0 xs"
   @mistake "passes the list before the start value to foldl" *)
fun total (xs : int list) = foldl (fn (x, acc) => x + acc) xs 0;
