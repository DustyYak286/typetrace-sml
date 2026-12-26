(* Mistake: more signature mismatches: type arity, a less general value, constructors, a missing substructure, an unbound signature, equality types, functor arguments. *)
signature S = sig type 'a t val f : 'a -> 'a t end;
(* error *)
structure A : S = struct type t = int fun f x = x end;
(* error *)
structure B : S = struct type 'a t = 'a list fun f (x : int) = [x] end;
signature D = sig datatype d = X | Y of int end;
(* error *)
structure C : D = struct datatype d = X | Y of string end;
(* error *)
structure E : D = struct datatype d = X | Y of int | Z end;
signature N = sig structure Sub : sig val v : int end end;
(* error *)
structure F : N = struct val v = 3 end;
(* error *)
structure G : UNKNOWN = struct end;
signature EQ = sig val same : ''a * ''a -> bool end;
structure H : EQ = struct fun same (x, y) = true end;
(* error *)
structure I : EQ = struct fun same (x : int, y) = x = y end;
functor Need (X : sig type t val x : t end) = struct val y = X.x end;
(* error *)
structure J = Need (struct val x = 3 end);
(* error *)
structure K = Need (struct type t = int end);
val fine = 1;
