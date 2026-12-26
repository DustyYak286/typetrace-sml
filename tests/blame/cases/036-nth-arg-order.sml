(* @bug "(2, [10, 20, 30])" @fix "([10, 20, 30], 2)"
   @mistake "swaps the arguments of List.nth" *)
val third = List.nth (2, [10, 20, 30]);
