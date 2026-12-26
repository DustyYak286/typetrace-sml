(* @bug "+" @nth 2 @fix "::"
   @mistake "uses + where :: builds the list" *)
fun incAll [] = []
  | incAll (x :: xs) = x + 1 + incAll xs;
