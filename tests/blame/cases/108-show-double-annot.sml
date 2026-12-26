(* @bug "x * 2" @fix "Int.toString (x * 2)"
   @mistake "returns an int where the written result type is string" *)
fun showDouble (x : int) : string = x * 2;
