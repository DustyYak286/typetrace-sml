(* @bug "x mod 2" @fix "x mod 2 = 0"
   @mistake "gives List.filter a function returning int" *)
val evens = List.filter (fn x => x mod 2) [1, 2, 3, 4];
