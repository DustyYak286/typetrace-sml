(* @bug "size" @fix "length"
   @mistake "uses size (strings) on a list" *)
fun average xs = real (foldl (op +) 0 xs) / real (size xs);
