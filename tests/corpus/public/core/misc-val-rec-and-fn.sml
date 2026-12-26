(* val rec, fn with several clauses, and case on functions' results. *)
val rec len = fn [] => 0 | _ :: xs => 1 + len xs;
val rec even = fn 0 => true | n => odd (n - 1)
and odd = fn 0 => false | n => even (n - 1);
val classify = fn 0 => "zero" | 1 => "one" | _ => "many";
val first = fn (x, _) => x;
fun swapAll l = map (fn (a, b) => (b, a)) l;
val swapped = swapAll [(1, "a"), (2, "b")];
val pick = fn SOME x => x | NONE => 0;
fun describe n =
  case (n mod 2, n > 10) of
    (0, true) => "big even"
  | (0, false) => "small even"
  | (_, true) => "big odd"
  | _ => "small odd";
val d = describe 13;
val l = len [1, 2, 3];
