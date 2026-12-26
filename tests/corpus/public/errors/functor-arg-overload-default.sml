(* Mistake: `op <` in a structure has no type yet, so SML/NJ picks int for it,
   and a functor that needs string comparison rejects the structure. *)
functor MkTree (O : sig type t val lt : t * t -> bool end) =
struct
  datatype tree = Leaf | Node of tree * O.t * tree
  fun insert (x, Leaf) = Node (Leaf, x, Leaf)
    | insert (x, Node (l, y, r)) =
        if O.lt (x, y) then Node (insert (x, l), y, r) else Node (l, y, insert (x, r))
end;

structure IntTree = MkTree (struct type t = int val lt = op < end);

(* error *)
structure StringTree = MkTree (struct type t = string val lt = op < end);

(* Fixed: say which < is meant. *)
structure StringTreeFixed = MkTree (struct type t = string fun lt (a : string, b) = a < b end);
val t = StringTreeFixed.insert ("b", StringTreeFixed.insert ("a", StringTreeFixed.Leaf));
