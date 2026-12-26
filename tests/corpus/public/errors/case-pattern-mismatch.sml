(* Mistake: the patterns of one case expression have different types. *)
(* error *)
fun describe x =
  case x of
    [] => "empty"
  | SOME y => "one";
