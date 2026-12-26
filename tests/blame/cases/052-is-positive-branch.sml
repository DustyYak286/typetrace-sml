(* @bug "\"no\"" @fix "false"
   @mistake "returns a string where a bool is meant" *)
fun isPositive x = if x > 0 then true else "no";
