(* Mistake: a structure leaves out a value its signature requires. *)
signature STACK =
sig
  type 'a t
  val empty : 'a t
  val push : 'a * 'a t -> 'a t
  val pop : 'a t -> ('a * 'a t) option
end;
(* error *)
structure ListStack :> STACK =
struct
  type 'a t = 'a list
  val empty = []
  fun push (x, s) = x :: s
end;
