(* @bug "range (1, 10)" @fix "range 1 10"
   @mistake "calls a curried function with a tuple" *)
fun range lo hi = if lo > hi then [] else lo :: range (lo + 1) hi;
val r = range (1, 10);
