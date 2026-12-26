(* @bug "Int.toString" @fix "Real.toString"
   @mistake "uses Int.toString on a real" *)
fun showAvg (a : real) = "avg: " ^ Int.toString a;
