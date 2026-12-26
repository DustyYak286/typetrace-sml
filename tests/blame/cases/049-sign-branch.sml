(* @bug "\"zero\"" @fix "0"
   @mistake "returns a string from one branch, ints from the others" *)
fun sign n = if n > 0 then 1 else if n < 0 then ~1 else "zero";
