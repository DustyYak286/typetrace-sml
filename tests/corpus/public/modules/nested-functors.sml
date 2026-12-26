(* Functors that take and build structures holding other structures. *)
signature COLL = sig type 'a t val empty : 'a t val add : 'a * 'a t -> 'a t val toList : 'a t -> 'a list end;
structure ListColl : COLL = struct type 'a t = 'a list val empty = [] fun add (x, xs) = x :: xs fun toList xs = xs end;
functor Counted (C : COLL) = struct
  structure Inner = C
  type 'a t = int * 'a C.t
  val empty = (0, C.empty)
  fun add (x, (n, c)) = (n + 1, C.add (x, c))
  fun toList (_, c) = C.toList c
  fun size (n, _) = n
end;
structure CL = Counted (ListColl);
val c1 = CL.add (5, CL.empty);
val n1 = CL.size c1;
val l1 = CL.toList c1;
structure CC = Counted (Counted (ListColl) : COLL);
val c2 = CC.add ("x", CC.empty);
functor Pair (structure L : COLL structure R : COLL) = struct
  local open L in fun left x = add (x, empty) end
  fun right x = R.add (x, R.empty)
end;
structure PR = Pair (structure L = ListColl structure R = CL);
val pl = PR.left 1;
val prr = PR.right true;
