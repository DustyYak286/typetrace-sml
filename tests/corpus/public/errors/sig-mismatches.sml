(* Mistake: structures that do not match their signatures (missing value, missing type, wrong type, wrong definition, not an equality type). *)
signature STACK =
sig
  type 'a t
  val empty : 'a t
  val push : 'a * 'a t -> 'a t
  val pop : 'a t -> ('a * 'a t) option
end;

(* pop is missing *)
(* error *)
structure NoPop :> STACK =
struct
  type 'a t = 'a list
  val empty = []
  fun push (x, s) = x :: s
end;

(* the type t is missing *)
(* error *)
structure NoType :> STACK =
struct
  val empty = []
  fun push (x, s) = x :: s
  fun pop [] = NONE
    | pop (x :: s) = SOME (x, s)
end;

(* push is less general than its spec *)
(* error *)
structure IntOnly :> STACK =
struct
  type 'a t = 'a list
  val empty = []
  fun push (x, s) = (x + 0) :: s
  fun pop [] = NONE
    | pop (x :: s) = SOME (x, s)
end;

signature FIXED = sig type t = int val x : t end;

(* t must be int *)
(* error *)
structure WrongDef : FIXED =
struct
  type t = string
  val x = "one"
end;

signature EQT = sig eqtype t end;

(* real is not an equality type *)
(* error *)
structure NotEq : EQT = struct type t = real end;
