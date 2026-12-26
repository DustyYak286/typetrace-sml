(* @bug "3.0" @fix "3"
   @mistake "puts a real in a list of ints" *)
val total = foldr (fn (x, acc) => x + acc) 0 [1, 2, 3.0];
