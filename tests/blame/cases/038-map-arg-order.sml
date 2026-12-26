(* @bug "[1, 2, 3] (fn x => x * x)" @fix "(fn x => x * x) [1, 2, 3]"
   @mistake "passes the list before the function to map" *)
val squares = map [1, 2, 3] (fn x => x * x);
