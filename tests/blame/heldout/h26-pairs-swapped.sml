(* @bug "(\"c\", 3)" @fix "(3, \"c\")"
   @mistake "swaps the components of one pair in a list" *)
val pairs = [(1, "a"), (2, "b"), ("c", 3)];
