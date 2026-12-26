(* @bug "(fn x => x * 2, [1, 2, 3])" @fix "(fn x => x * 2) [1, 2, 3]"
   @mistake "calls the curried map with a tuple" *)
val doubled = map (fn x => x * 2, [1, 2, 3]);
