(* Type abbreviations with type: names for existing types. *)
type point = int * int;
type 'a pair = 'a * 'a;
type ('k, 'v) table = ('k * 'v) list;
type name = string;
fun origin () : point = (0, 0);
fun move ((x, y) : point, dx, dy) : point = (x + dx, y + dy);
fun swapPair ((a, b) : 'a pair) : 'a pair = (b, a);
val p : point = (1, 2);
val q = move (p, 3, 4);
val names : name list = ["ada", "alan"];
val tbl : (string, int) table = [("a", 1)];
fun lookup (k, tbl : (''k, 'v) table) = List.find (fn (k', _) => k' = k) tbl;
val found = lookup ("a", tbl);
type intPred = int -> bool;
val isPos : intPred = fn n => n > 0;
