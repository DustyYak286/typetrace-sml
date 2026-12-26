(* @bug "([1, 2], 3)" @fix "(3, [1, 2])"
   @mistake "swaps the element and the list" *)
fun member (x, []) = false
  | member (x, y :: ys) = x = y orelse member (x, ys);
val found = member ([1, 2], 3);
