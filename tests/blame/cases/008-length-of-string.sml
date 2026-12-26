(* @bug "length" @fix "size"
   @mistake "uses length (lists) on a string" *)
fun isLong s = length s > 10 andalso String.isPrefix "a" s;
