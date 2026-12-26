(* @bug "@" @fix "^"
   @mistake "joins strings with @ (lists) instead of ^" *)
fun joinAll [] = ""
  | joinAll (s :: ss) = s @ joinAll ss;
