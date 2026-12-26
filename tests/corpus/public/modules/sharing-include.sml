(* include, nested structure specs and sharing. *)
signature EQ =
sig
  type t
  val eq : t * t -> bool
end;

signature ORDERED =
sig
  include EQ
  val lt : t * t -> bool
end;

structure IntOrdered : ORDERED =
struct
  type t = int
  fun eq (x : int, y) = x = y
  fun lt (x : int, y) = x < y
end;

val b1 = IntOrdered.lt (1, 2);

signature PAIR =
sig
  structure Fst : EQ
  structure Snd : EQ
  type t
  sharing type t = Fst.t
end;

structure P : PAIR =
struct
  structure Fst = IntOrdered
  structure Snd = struct type t = string fun eq (a : string, b) = a = b end
  type t = int
end;

val b2 = P.Fst.eq (1, 1);
val b3 = P.Snd.eq ("a", "b");
