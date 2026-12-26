(* Mistake: raising something that is not an exception, or forgetting its argument. *)
(* error *)
fun fail1 () = raise "bad input";
(* error *)
fun fail2 () = raise Fail;
fun fail3 () = raise Fail "bad input";
exception Bad of int;
(* error *)
fun fail4 () = raise Bad "x";
