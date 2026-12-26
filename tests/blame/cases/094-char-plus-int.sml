(* @bug "#\"a\"" @fix "ord #\"a\""
   @mistake "does arithmetic on a char" *)
val code = #"a" + 1;
