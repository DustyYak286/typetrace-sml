(* where S = T (SML/NJ): the signature's structure S is the structure T, so
   S's types are T's types. *)
signature COEFF =
sig
  type t
  val zero : t
  val plus : t * t -> t
  val show : t -> string
end;

structure IntCoeff =
struct
  type t = int
  val zero = 0
  fun plus (a, b) = a + b
  val show = Int.toString
end;

signature POLY =
sig
  structure C : COEFF
  type poly
  val const : C.t -> poly
  val add : poly * poly -> poly
  val coeff : poly * int -> C.t
end;

functor ListPoly (Co : COEFF) :> POLY where C = Co =
struct
  structure C : COEFF = Co
  type poly = C.t list
  fun const c = [c]
  fun add ([], q) = q
    | add (p, []) = p
    | add (a :: p, b :: q) = C.plus (a, b) :: add (p, q)
  fun coeff ([], _) = C.zero
    | coeff (a :: _, 0) = a
    | coeff (_ :: p, i) = coeff (p, i - 1)
end;

structure IntPoly = ListPoly (IntCoeff);
val p = IntPoly.add (IntPoly.const 3, IntPoly.const 4);
val c0 = IntPoly.coeff (p, 0);
val sum = IntPoly.coeff (p, 0) + 1;
val shown = IntPoly.C.show c0;

(* Inside a signature, S = a structure specified before it. *)
signature PAIR =
sig
  structure C : COEFF
  structure P : POLY where C = C
  val lead : P.poly -> C.t
end;

functor MkPair (Co : COEFF) :> PAIR where C = Co =
struct
  structure C : COEFF = Co
  structure P : POLY where C = C = ListPoly (C)
  fun lead q = P.coeff (q, 0)
end;

structure IntPair = MkPair (IntCoeff);
val l = IntPair.lead (IntPair.P.const 7);
val l1 = IntPair.lead (IntPair.P.const 7) + 1;

(* Through : the structure's own types show; through :> the types of T. *)
structure Other = struct type t = int val zero = 0 fun plus (a, b) = a + b val show = Int.toString end;
structure Clear : POLY where C = IntCoeff =
struct
  structure C = Other
  type poly = int list
  fun const c = [c]
  fun add (p, q) = p @ q
  fun coeff (p, i) = List.nth (p, i)
end;
structure Sealed :> POLY where C = IntCoeff =
struct
  structure C = Other
  type poly = int list
  fun const c = [c]
  fun add (p, q) = p @ q
  fun coeff (p, i) = List.nth (p, i)
end;
val clear = Clear.coeff;
val sealed = Sealed.coeff;
val z = Sealed.C.zero;
