(* @bug "Fail" @fix "Fail \"empty\""
   @mistake "raises Fail without its message" *)
fun first [] = raise Fail
  | first (x :: _) = x;
