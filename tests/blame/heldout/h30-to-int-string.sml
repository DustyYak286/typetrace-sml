(* @bug "\"7\"" @fix "#\"7\""
   @mistake "passes a string where a char is expected" *)
fun toInt c = ord c - ord #"0";
val d = toInt "7";
