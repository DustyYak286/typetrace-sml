(* Mistake: functor and signature errors: a sharing violation, where type on an unknown type, an unbound signature, a wrong value in a substructure, an opaque type used as int, a missing value in a functor argument. *)
signature ORD = sig type t val compare : t * t -> order end;
functor F (structure A : ORD structure B : ORD sharing type A.t = B.t) = struct end;
(* error *)
structure Bad = F (structure A = struct type t = int val compare = Int.compare end structure B = struct type t = string val compare = String.compare end);
(* error *)
signature W = ORD where type u = int;
(* error *)
functor G (X : NOPE) = struct end;
signature NS = sig structure S : sig val v : int end end;
(* error *)
structure N : NS = struct structure S = struct val v = "no" end end;
structure Op :> ORD = struct type t = int val compare = Int.compare end;
(* error *)
val leak = Op.compare (1, 2);
functor H (X : ORD) = struct val c = X.compare end;
(* error *)
structure H1 = H (struct type t = int end);
val ok = 0;
