(* include, and an abstract eqtype that can still be compared with =. *)
signature BASE = sig eqtype t val zero : t end;
signature MORE = sig include BASE val succ : t -> t val isZero : t -> bool end;
structure Nat :> MORE = struct type t = int val zero = 0 fun succ n = n + 1 fun isZero n = n = 0 end;
val z = Nat.succ Nat.zero = Nat.zero;
val zs = [Nat.zero, Nat.succ Nat.zero];
datatype color = Red | Green;
signature COLORS = sig datatype color = datatype color val all : color list end;
structure Colors : COLORS = struct datatype color = datatype color val all = [Red, Green] end;
val c = Colors.Red;
val cs = Colors.all;
signature POINT = sig type point = int * int val origin : point val move : point -> point end;
structure Point :> POINT = struct type point = int * int val origin = (0, 0) fun move (x, y) = (x + 1, y) end;
val o1 = Point.move Point.origin;
val o2 = #1 o1 + 1;
