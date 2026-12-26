(* @bug "0" @fix "EQUAL"
   @mistake "returns 0 where an order is meant" *)
fun cmp (a, b) = if a < b then LESS else if a > b then GREATER else 0;
