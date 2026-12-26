(* The option type: SOME and NONE for results that may be missing. *)
fun safeDiv (_, 0) = NONE
  | safeDiv (x, y) = SOME (x div y);
fun getOr (SOME x, _) = x
  | getOr (NONE, d) = d;
fun firstElem [] = NONE
  | firstElem (x :: _) = SOME x;
fun mapOpt f NONE = NONE
  | mapOpt f (SOME x) = SOME (f x);
fun bindOpt NONE _ = NONE
  | bindOpt (SOME x) f = f x;
val q = safeDiv (10, 2);
val v = valOf q;
val present = isSome q;
val withDefault = getOpt (NONE, 7);
val lifted = Option.map (fn x => x + 1) (SOME 3);
val strOpt = mapOpt Int.toString (SOME 12);
fun lookup (k, []) = NONE
  | lookup (k, (k', v) :: rest) = if k = k' then SOME v else lookup (k, rest);
val found = lookup ("b", [("a", 1), ("b", 2)]);
