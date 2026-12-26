(* @bug "n mod 2" @fix "n mod 2 = 1"
   @mistake "uses an int as an if condition" *)
fun pick n = if n mod 2 then "odd" else "even";
