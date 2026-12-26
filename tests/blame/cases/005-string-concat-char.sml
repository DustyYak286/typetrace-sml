(* @bug "#\"!\"" @fix "\"!\""
   @mistake "joins a char to a string with ^" *)
fun addBang s = s ^ #"!";
