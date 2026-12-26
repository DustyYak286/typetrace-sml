(* Mutually recursive datatypes, withtype, and abstype. *)
datatype expr = Num of int | Block of stmt list | Plus of expr * expr
and stmt = Assign of string * expr | Print of expr;
fun evalE (Num n) = n
  | evalE (Block ss) = foldl (fn (s, acc) => acc + countS s) 0 ss
  | evalE (Plus (a, b)) = evalE a + evalE b
and countS (Assign (_, e)) = evalE e
  | countS (Print e) = evalE e;
val r = evalE (Block [Assign ("x", Num 3), Print (Plus (Num 1, Num 2))]);
datatype 'a rose = Rose of 'a * 'a forest
withtype 'a forest = 'a rose list;
fun sizeRose (Rose (_, kids)) = 1 + foldl (fn (k, acc) => acc + sizeRose k) 0 kids;
val tree = Rose (1, [Rose (2, []), Rose (3, [Rose (4, [])])]);
val s = sizeRose tree;
abstype counter = C of int
with
  val start = C 0
  fun tick (C n) = C (n + 1)
  fun read (C n) = n
end;
val c = read (tick (tick start));
datatype ordering = datatype order;
val lt : ordering = LESS;
