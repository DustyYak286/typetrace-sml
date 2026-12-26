(* Functors whose parameter is a list of specifications. *)
signature SCORED =
sig
  type item
  val score : item -> int
end;

structure Length : SCORED = struct type item = string val score = size end;
structure Distance : SCORED = struct type item = int fun score n = abs n end;

functor Both (structure A : SCORED
              structure B : SCORED) : SCORED =
struct
  type item = A.item * B.item
  fun score (a, b) = A.score a + B.score b
end;

structure Mixed = Both (structure A = Length
                        structure B = Distance);
val c = Mixed.score ("abc", ~4);

functor Twice (val f : int -> int) =
struct
  fun twice x = f (f x)
end;

structure AddTwo = Twice (val f = fn x => x + 1);
val four = AddTwo.twice 2;
