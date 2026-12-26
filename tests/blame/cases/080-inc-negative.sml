(* @bug "-1" @fix "~1"
   @mistake "writes a negative number with - instead of ~" *)
fun inc x = x + 1;
val y = inc -1;
