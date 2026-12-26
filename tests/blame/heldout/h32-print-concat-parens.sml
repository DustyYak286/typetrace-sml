(* @bug "print \"Hi \" ^ name" @fix "print (\"Hi \" ^ name)"
   @mistake "forgets parentheses around the argument of print" *)
fun greet (name : string) = print "Hi " ^ name;
