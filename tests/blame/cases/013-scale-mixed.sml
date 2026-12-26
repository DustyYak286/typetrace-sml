(* @bug "k" @nth 2 @fix "real k"
   @mistake "multiplies an int by a real without converting" *)
fun scale (k : int, x : real) = k * x;
