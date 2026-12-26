(* Equality types: functions that use = get ''a type variables. *)
fun member (x, []) = false
  | member (x, y :: ys) = x = y orelse member (x, ys);
fun remove (x, []) = []
  | remove (x, y :: ys) = if x = y then remove (x, ys) else y :: remove (x, ys);
fun dedup [] = []
  | dedup (x :: xs) = x :: dedup (remove (x, xs));
fun assoc (k, []) = NONE
  | assoc (k, (k', v) :: rest) = if k = k' then SOME v else assoc (k, rest);
fun allEqual [] = true
  | allEqual [_] = true
  | allEqual (x :: y :: rest) = x = y andalso allEqual (y :: rest);
datatype shape = Circle of int | Square of int;
val sameShape = Circle 1 = Circle 1;
val inList = member (Square 2, [Circle 2, Square 2]);
val pairsEq = (1, "a") = (1, "a");
val listsEq = [[1], [2]] = [[1], [2]];
fun notEqual (a, b) = a <> b;
val strs = dedup ["a", "b", "a"];
