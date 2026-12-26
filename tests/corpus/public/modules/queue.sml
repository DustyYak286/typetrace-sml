(* A functional queue behind a signature, implemented with two lists. *)
signature QUEUE =
sig
  type 'a queue
  exception Empty
  val empty : 'a queue
  val isEmpty : 'a queue -> bool
  val enq : 'a queue * 'a -> 'a queue
  val deq : 'a queue -> 'a * 'a queue
end;
structure TwoListQueue :> QUEUE =
struct
  type 'a queue = 'a list * 'a list
  exception Empty
  val empty = ([], [])
  fun isEmpty ([], []) = true
    | isEmpty _ = false
  fun enq ((front, back), x) = (front, x :: back)
  fun deq ([], []) = raise Empty
    | deq ([], back) = deq (rev back, [])
    | deq (x :: front, back) = (x, (front, back))
end;
val q = TwoListQueue.enq (TwoListQueue.enq (TwoListQueue.empty, 1), 2);
val (first, rest) = TwoListQueue.deq q;
val emptyNow = TwoListQueue.isEmpty rest;
