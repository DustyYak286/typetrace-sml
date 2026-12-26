(* @bug "xs (fn x => x mod 2 = 0)" @fix "(fn x => x mod 2 = 0) xs"
   @mistake "passes the list before the function to List.filter" *)
fun evens xs = List.filter xs (fn x => x mod 2 = 0);
