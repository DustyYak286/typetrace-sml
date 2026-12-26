(* @bug "/" @fix "div"
   @mistake "divides ints with /" *)
fun average (a, b) = (a + b) / 2;
val avg = average (3, 4);
