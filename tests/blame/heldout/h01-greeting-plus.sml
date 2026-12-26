(* @bug "first + \" \" + last" @fix "first ^ \" \" ^ last"
   @mistake "joins strings with + instead of ^" *)
fun greeting (first, last) = first + " " + last;
