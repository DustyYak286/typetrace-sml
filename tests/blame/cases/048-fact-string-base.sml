(* @bug "\"1\"" @fix "1"
   @mistake "returns a string from the base case" *)
fun fact 0 = "1"
  | fact n = n * fact (n - 1);
