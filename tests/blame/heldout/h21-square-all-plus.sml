(* @bug "+" @fix "::"
   @mistake "uses + where :: builds the list" *)
fun squareAll [] = []
  | squareAll (x :: xs) = x * x + squareAll xs;
