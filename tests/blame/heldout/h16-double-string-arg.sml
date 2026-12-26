(* @bug "\"4\"" @fix "4"
   @mistake "passes a string where an int is expected" *)
fun double x = x * 2;
val y = double "4";
