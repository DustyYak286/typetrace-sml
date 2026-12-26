(* Exceptions for backtracking: making change with a list of coin values. *)
exception NoChange;
fun change (_, 0) = []
  | change ([], _) = raise NoChange
  | change (coin :: coins, amt) =
      if coin > amt then change (coins, amt)
      else (coin :: change (coin :: coins, amt - coin)) handle NoChange => change (coins, amt);
val c1 = change ([5, 2], 16);
val c2 = (change ([5, 3], 7); "found") handle NoChange => "impossible";
exception Found of int;
fun findFirst p xs = (List.app (fn x => if p x then raise Found x else ()) xs; NONE)
  handle Found x => SOME x;
val f = findFirst (fn x => x > 2) [1, 2, 3, 4];
fun changeOpt (coins, amt) = SOME (change (coins, amt)) handle NoChange => NONE;
val none = changeOpt ([4], 6);
