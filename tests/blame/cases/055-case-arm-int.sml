(* @bug "n" @nth 3 @fix "Int.toString n"
   @mistake "returns an int from one arm, strings from the others" *)
fun describe n =
  case n of
    0 => "zero"
  | 1 => "one"
  | _ => n;
