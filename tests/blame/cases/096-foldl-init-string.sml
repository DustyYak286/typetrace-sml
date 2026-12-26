(* @bug "0" @fix "\"\""
   @mistake "starts a string fold at 0" *)
val total = foldl (fn (s, acc) => acc ^ s) 0 ["a", "b"];
