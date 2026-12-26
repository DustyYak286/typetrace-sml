(* @bug "\"false\"" @fix "false"
   @mistake "returns a string where a bool is meant" *)
datatype color = Red | Green;
fun isRed Red = true
  | isRed Green = "false";
