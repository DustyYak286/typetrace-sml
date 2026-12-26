(* @bug "add (1, 2)" @fix "add 1 2"
   @mistake "calls a curried function with a tuple" *)
fun add x y = x + y;
val three = add (1, 2);
