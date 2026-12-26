(* @bug "ss \"\"" @fix "\"\" ss"
   @mistake "passes the list before the start value to foldr" *)
fun concatAll ss = foldr (op ^) ss "";
