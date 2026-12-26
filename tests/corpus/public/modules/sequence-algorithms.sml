(* Algorithms written against a sequence interface: reverse, transpose and counting. *)
structure Seq =
struct
  type 'a seq = 'a vector
  fun length s = Vector.length s
  fun nth s i = Vector.sub (s, i)
  fun tabulate f n = Vector.tabulate (n, f)
  fun fromList l = Vector.fromList l
  fun map f s = Vector.map f s
  fun reduce f b s = Vector.foldr f b s
end;
fun reverse (s : 'a Seq.seq) : 'a Seq.seq =
  Seq.tabulate (fn i => Seq.nth s (Seq.length s - 1 - i)) (Seq.length s);
fun transpose (m : 'a Seq.seq Seq.seq) : 'a Seq.seq Seq.seq =
  Seq.tabulate (fn c => Seq.tabulate (fn r => Seq.nth (Seq.nth m r) c) (Seq.length m))
    (Seq.length (Seq.nth m 0));
fun count p s = Seq.reduce (op +) 0 (Seq.map (fn x => if p x then 1 else 0) s);
val v = Seq.fromList [1, 2, 3];
val rv = reverse v;
val m = transpose (Seq.fromList [Seq.fromList [1, 2], Seq.fromList [3, 4]]);
val odds = count (fn x => x mod 2 = 1) v;
