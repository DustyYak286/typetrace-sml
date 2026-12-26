(* A sequence interface, implemented with lists. *)
signature SEQ =
sig
  type 'a seq
  val empty : unit -> 'a seq
  val singleton : 'a -> 'a seq
  val length : 'a seq -> int
  val nth : 'a seq -> int -> 'a
  val tabulate : (int -> 'a) -> int -> 'a seq
  val fromList : 'a list -> 'a seq
  val map : ('a -> 'b) -> 'a seq -> 'b seq
  val filter : ('a -> bool) -> 'a seq -> 'a seq
  val reduce : ('a * 'a -> 'a) -> 'a -> 'a seq -> 'a
  val append : 'a seq * 'a seq -> 'a seq
end;
structure ListSeq :> SEQ =
struct
  type 'a seq = 'a list
  fun empty () = []
  fun singleton x = [x]
  val length = List.length
  fun nth s i = List.nth (s, i)
  fun tabulate f n = List.tabulate (n, f)
  fun fromList l = l
  val map = List.map
  val filter = List.filter
  fun reduce f b s = foldr f b s
  val append = op @
end;
val s = ListSeq.tabulate (fn i => i * i) 5;
val n = ListSeq.length s;
val third = ListSeq.nth s 2;
val total = ListSeq.reduce (op +) 0 s;
val evens = ListSeq.filter (fn x => x mod 2 = 0) s;
