(* @bug "a * a + b * b" @fix "real (a * a + b * b)"
   @mistake "passes an int to Math.sqrt" *)
fun diagonal (a : int, b : int) = Math.sqrt (a * a + b * b);
