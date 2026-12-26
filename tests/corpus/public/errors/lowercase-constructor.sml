(* Mistake: a misspelled constructor in a pattern is just a variable, so it matches
   everything and makes the following rules redundant. *)
(* error *)
fun describe opt =
  case opt of
    none => "nothing"
  | SOME x => "something";
fun describeFixed opt =
  case opt of
    NONE => "nothing"
  | SOME x => "something";
