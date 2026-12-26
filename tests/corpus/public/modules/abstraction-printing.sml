(* How values of a structure's types print: abstract types keep the structure's name. *)
signature NUM =
sig
  type t
  val fromInt : int -> t
  val add : t * t -> t
  val toInt : t -> int
end;
structure Nat :> NUM =
struct
  type t = int
  fun fromInt n = if n < 0 then 0 else n
  fun add (a, b) = a + b
  fun toInt n = n
end;
structure TNat : NUM =
struct
  type t = int
  fun fromInt n = if n < 0 then 0 else n
  fun add (a, b) = a + b
  fun toInt n = n
end;
val a = Nat.fromInt 3;
val b = Nat.add (a, a);
val c = TNat.fromInt 3;
val d = TNat.add (c, 4);
val pair = (a, c);
val listOfT = [Nat.fromInt 1, Nat.fromInt 2];
fun double (x : Nat.t) = Nat.add (x, x);
