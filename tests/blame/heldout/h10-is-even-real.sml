(* @bug "4.0" @fix "4"
   @mistake "passes a real where an int is expected" *)
fun isEven n = n mod 2 = 0;
val b = isEven 4.0;
