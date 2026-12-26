(* @bug "/" @fix "div"
   @mistake "divides ints with /" *)
fun avg3 (a, b, c) = (a + b + c) / 3;
val m = avg3 (1, 2, 3);
