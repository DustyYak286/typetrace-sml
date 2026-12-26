(* @bug "9" @fix "9.0"
   @mistake "divides a real by an int literal" *)
fun toCelsius f = (f - 32.0) * 5.0 / 9;
