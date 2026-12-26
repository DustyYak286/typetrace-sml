(* @bug "5" @fix "[5]"
   @mistake "passes an element where a list is expected" *)
fun inc xs = map (fn x => x + 1) xs;
val ys = inc 5;
