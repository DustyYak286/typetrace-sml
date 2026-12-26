(* @bug "add 1 2" @fix "add (1, 2)"
   @mistake "calls a tupled function with curried arguments" *)
fun add (x, y) = x + y;
val three = add 1 2;
