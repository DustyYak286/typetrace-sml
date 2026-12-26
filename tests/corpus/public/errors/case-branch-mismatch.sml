(* Mistake: the branches of a case return different types. *)
(* error *)
fun describe opt =
  case opt of
    NONE => "nothing"
  | SOME n => n + 1;
(* error *)
fun sign n =
  case Int.compare (n, 0) of
    LESS => ~1
  | EQUAL => 0
  | GREATER => true;
