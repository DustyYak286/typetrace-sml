(* @bug "length xs" @fix "real (length xs)"
   @mistake "divides a real by an int length" *)
fun mean xs = foldl (op +) 0.0 xs / length xs;
