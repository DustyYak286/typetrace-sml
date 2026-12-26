(* @bug "mult (3, 4)" @fix "mult 3 4"
   @mistake "calls a curried function with a tuple" *)
fun mult x y = x * y;
val p = mult (3, 4);
