(* @bug "SOME _" @fix "_"
   @mistake "matches an option pattern against a list" *)
fun describe xs =
  case xs of
    [] => "empty"
  | [_] => "one"
  | SOME _ => "many";
