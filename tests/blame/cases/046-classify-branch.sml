(* @bug "n" @nth 4 @fix "\"positive\""
   @mistake "returns an int from one branch, strings from the others" *)
fun classify n =
  if n < 0 then "negative"
  else if n = 0 then "zero"
  else n;
