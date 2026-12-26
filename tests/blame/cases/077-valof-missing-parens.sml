(* @bug "valOf SOME 3" @fix "valOf (SOME 3)"
   @mistake "forgets parentheses around a nested call" *)
val x = valOf SOME 3;
