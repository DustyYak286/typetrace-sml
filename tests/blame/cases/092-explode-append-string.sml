(* @bug "\"!\"" @fix "explode \"!\""
   @mistake "appends a string to a char list" *)
fun shout s = implode (explode s @ "!");
