(* @bug "(1, 2, 3)" @fix "[1, 2, 3]"
   @mistake "passes a tuple where a list is expected" *)
fun firstTwo (x :: y :: _) = (x, y);
val p = firstTwo (1, 2, 3);
