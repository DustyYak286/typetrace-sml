(* @bug "[\"a\", \"b\"]" @fix "\"ab\""
   @mistake "passes a list where a string is expected" *)
fun lengthOf s = String.size s;
val n = lengthOf ["a", "b"];
