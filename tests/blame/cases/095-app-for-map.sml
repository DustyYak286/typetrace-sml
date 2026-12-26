(* @bug "app" @fix "map"
   @mistake "uses app where map builds a list" *)
val lens = app size ["a", "bc"];
