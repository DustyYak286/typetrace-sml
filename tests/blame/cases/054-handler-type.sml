(* @bug "\"none\"" @fix "0"
   @mistake "returns a string from a handler of an int expression" *)
fun safeHead (xs : int list) = hd xs handle Empty => "none";
