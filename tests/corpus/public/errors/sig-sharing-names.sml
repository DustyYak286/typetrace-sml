(* Mistake: a sharing constraint names something that is not a type or
   structure of the signature, or shares types with different numbers of
   type arguments. *)
signature ORD = sig type t val compare : t * t -> order end;

(* error *)
signature PAIR1 = sig structure A : ORD structure B : ORD sharing type A.t = int end;
(* error *)
signature PAIR2 = sig structure A : ORD structure B : ORD sharing type A.t = B.u end;
(* error *)
signature PAIR3 = sig structure A : ORD sharing A = List end;
(* error *)
signature PAIR4 = sig structure A : ORD structure B : ORD sharing A.C = B end;
(* error *)
signature ARITY = sig type t type 'a u type ('a, 'b) v sharing type t = u = v end;
(* error *)
signature ARITY2 = sig structure A : sig type t end structure B : sig type 'a t end sharing A = B end;
signature FINE = sig structure A : ORD structure B : ORD sharing type A.t = B.t end;
