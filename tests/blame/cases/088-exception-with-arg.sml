(* @bug "NotFound k" @fix "NotFound"
   @mistake "gives an argument to an exception that takes none" *)
exception NotFound;
fun find (k, []) = raise NotFound k
  | find (k, (k', v) :: rest) = if k = k' then v else find (k, rest);
