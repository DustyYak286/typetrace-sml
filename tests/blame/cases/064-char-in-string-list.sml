(* @bug "#\"c\"" @fix "\"c\""
   @mistake "puts a char in a list of strings" *)
val words = ["a", "b", #"c"];
