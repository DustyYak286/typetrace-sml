(* withtype in a signature's datatype spec (SML/NJ accepts it): the
   abbreviation is specified after the datatypes, as type u = ... *)
signature TREE =
sig
  datatype 'a tree = Leaf | Node of 'a branch
  withtype 'a branch = 'a tree * 'a * 'a tree
  val size : 'a tree -> int
end;

structure Tree :> TREE =
struct
  datatype 'a tree = Leaf | Node of 'a branch
  withtype 'a branch = 'a tree * 'a * 'a tree
  fun size Leaf = 0
    | size (Node (l, _, r)) = size l + 1 + size r
end;

val t = Tree.Node (Tree.Leaf, 3, Tree.Leaf);
val n = Tree.size t;
val b : int Tree.branch = (Tree.Leaf, 1, t);

(* A structure may define the abbreviation with a plain type declaration. *)
signature WRAP = sig datatype t = C of u withtype u = int and v = bool end;
structure W : WRAP = struct datatype t = C of int type u = int type v = bool end;
val w = W.C 4;

(* Equality goes through the abbreviation: int list admits it. *)
signature INTS = sig datatype t = I of u withtype u = int list end;
structure Ints :> INTS = struct datatype t = I of int list type u = int list end;
fun eqOnly (x : ''a) = x;
val same = eqOnly (Ints.I []);
