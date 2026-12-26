(* @bug "compose (fn x => x + 1) (fn x => x * 2)" @fix "compose (fn x => x + 1, fn x => x * 2)"
   @mistake "calls a tupled function with curried arguments" *)
fun compose (f, g) = fn x => f (g x);
val h = compose (fn x => x + 1) (fn x => x * 2);
