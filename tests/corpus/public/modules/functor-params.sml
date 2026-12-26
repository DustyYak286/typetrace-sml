(* Functor parameters written as a list of specifications, and functors applied twice. *)
functor Repeat (val times : int type t val show : t -> string) =
struct
  fun repeat x =
    let
      fun go 0 = ""
        | go n = show x ^ go (n - 1)
    in
      go times
    end
end;
structure ThreeInts = Repeat (val times = 3 type t = int val show = Int.toString);
val s = ThreeInts.repeat 7;
signature MONOID =
sig
  type t
  val unit : t
  val combine : t * t -> t
end;
functor Fold (M : MONOID) =
struct
  fun fold xs = foldl M.combine M.unit xs
end;
structure Sum = Fold (struct type t = int val unit = 0 val combine = op + end);
structure Concat = Fold (struct type t = string val unit = "" val combine = op ^ end);
val total = Sum.fold [1, 2, 3];
val joined = Concat.fold ["a", "b"];
