(* Mistake: a part of a value has the wrong type; the whole value has its own type. *)
(* error *)
val k = case SOME 1 of SOME true => 1 | _ => 2;
val k2 = case SOME 1 of SOME 1 => 1 | _ => 2;
(* error *)
val m = SOME 1 : bool option;
(* error *)
val n = [1] :: [2];
val n2 = 1 :: [2];
(* error *)
val p = case [1] of [true] => 1 | _ => 2;
(* error *)
val q = [1, "a", true];
(* error *)
val r = [(1, "a"), ("b", 2)];
val r2 = [(1, "a"), (2, "b")];
(* error *)
fun s [(1, "a"), ("b", 2)] = 0
  | s _ = 1;
(* error *)
fun t [a, 1, "b"] = a
  | t _ = 0;
