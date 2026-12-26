(* A priority queue functor: a structure inside a signature, where type on a nested type, and sharing. *)
signature ORD = sig type t val le : t * t -> bool end;
signature PQ = sig structure Elem : ORD type pq val empty : pq val insert : Elem.t * pq -> pq val min : pq -> Elem.t option end;
functor ListPQ (O : ORD) :> PQ where type Elem.t = O.t = struct
  structure Elem = O
  type pq = O.t list
  val empty = []
  fun insert (x, []) = [x]
    | insert (x, y :: ys) = if O.le (x, y) then x :: y :: ys else y :: insert (x, ys)
  fun min [] = NONE
    | min (x :: _) = SOME x
end;
structure IntOrd = struct type t = int fun le (a : int, b) = a <= b end;
structure P = ListPQ (IntOrd);
val p1 = P.insert (3, P.insert (1, P.empty));
val m1 = P.min p1;
signature TWO = sig structure A : ORD structure B : ORD sharing type A.t = B.t end;
functor Merge (X : TWO) = struct fun both (a : X.A.t, b : X.B.t) = X.A.le (a, b) andalso X.B.le (b, a) end;
structure M = Merge (struct structure A = IntOrd structure B = IntOrd end);
val same = M.both (2, 2);
functor Merge2 (structure A : ORD structure B : ORD sharing type A.t = B.t) = struct val f = fn (x : A.t) => B.le (x, x) end;
structure M2 = Merge2 (structure A = IntOrd structure B = IntOrd);
val f2 = M2.f;
