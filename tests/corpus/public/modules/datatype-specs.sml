(* Datatypes in signatures: the constructors stay visible. *)
signature SHAPE =
sig
  datatype shape = Circle of real | Rect of real * real
  val area : shape -> real
end;

structure Shape :> SHAPE =
struct
  datatype shape = Circle of real | Rect of real * real
  fun area (Circle r) = 3.14 * r * r
    | area (Rect (w, h)) = w * h
end;

val a1 = Shape.area (Shape.Circle 1.0);
val sq = Shape.Rect (2.0, 2.0);
fun isCircle (Shape.Circle _) = true
  | isCircle _ = false;

signature TREE =
sig
  datatype 'a tree = Leaf | Node of 'a tree * 'a * 'a tree
  val size : 'a tree -> int
  exception Empty
end;

structure Tree : TREE =
struct
  datatype 'a tree = Leaf | Node of 'a tree * 'a * 'a tree
  fun size Leaf = 0
    | size (Node (l, _, r)) = size l + 1 + size r
  exception Empty
end;

val t = Tree.Node (Tree.Leaf, "x", Tree.Leaf);
val n = Tree.size t;
