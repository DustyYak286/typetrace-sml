(* @bug "2" @fix "2.0"
   @mistake "passes an int where a real is expected" *)
fun area r = 3.14 * r * r;
val a = area 2;
