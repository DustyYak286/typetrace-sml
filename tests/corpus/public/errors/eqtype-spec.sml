(* Mistake: a signature promises an equality type (eqtype), but the structure uses a type
   without equality, or code compares values of a plain abstract type. *)
signature ID =
sig
  eqtype id
  val make : int -> id
end;
(* error *)
structure FunId : ID =
struct
  type id = unit -> int
  fun make n = fn () => n
end;
signature TOKEN =
sig
  type token
  val make : int -> token
end;
structure Token :> TOKEN = struct type token = int fun make n = n end;
(* error *)
val same = Token.make 1 = Token.make 1;
