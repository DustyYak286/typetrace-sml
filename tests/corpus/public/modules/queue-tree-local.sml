(* A queue with an exception, a tree functor applied twice, open, sharing of structures, and local around structures. *)
signature Q = sig type 'a q exception Empty val empty : 'a q val push : 'a * 'a q -> 'a q val pop : 'a q -> 'a * 'a q end;
structure Queue :> Q = struct
  type 'a q = 'a list * 'a list
  exception Empty
  val empty = ([], [])
  fun push (x, (f, b)) = (f, x :: b)
  fun pop ([], []) = raise Empty
    | pop ([], b) = pop (rev b, [])
    | pop (x :: f, b) = (x, (f, b))
end;
val q1 = Queue.push (1, Queue.empty);
val (x1, q2) = Queue.pop q1;
val safe = (Queue.pop q2; 0) handle Queue.Empty => ~1;
functor MkTree (O : sig type t val lt : t * t -> bool end) = struct
  datatype tree = Leaf | Node of tree * O.t * tree
  fun insert (x, Leaf) = Node (Leaf, x, Leaf)
    | insert (x, Node (l, y, r)) = if O.lt (x, y) then Node (insert (x, l), y, r) else Node (l, y, insert (x, r))
end;
structure IT = MkTree (struct type t = int val lt = op < end);
val t1 = IT.insert (3, IT.Leaf);
structure ST = MkTree (struct type t = string fun lt (a : string, b) = a < b end);
val t2 = ST.Node (ST.Leaf, "a", ST.Leaf);
open IT;
val t3 = insert (4, t1);
val t4 = Leaf;
signature SH = sig structure A : sig type t val x : t end structure B : sig type t val y : t end sharing A = B end;
structure Sh : SH = struct structure A = struct type t = int val x = 1 end structure B = struct type t = int val y = 2 end end;
val shx = Sh.A.x;
local
  structure Helper = struct fun double x = 2 * x end
in
  structure Pub = struct val four = Helper.double 2 end
end;
val four = Pub.four;
