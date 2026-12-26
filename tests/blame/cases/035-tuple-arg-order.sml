(* @bug "(3, \"ab\")" @fix "(\"ab\", 3)"
   @mistake "swaps the components of a tuple argument" *)
fun repeat (s, 0) = ""
  | repeat (s, n) = s ^ repeat (s, n - 1);
val r = repeat (3, "ab");
