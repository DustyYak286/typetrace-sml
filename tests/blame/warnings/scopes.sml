(* What a name in a pattern means follows scope, as in SML/NJ. *)

(* Exceptions are told apart by the path that reaches them, not by their name:
   an alias or another structure's exception of the same name is another one. *)
structure A = struct exception E exception F of int end
structure B = struct exception E exception F of int end
fun f A.E = 1 | f B.E = 2 | f _ = 3
fun g (A.F 1) = 1 | g (B.F 1) = 2 | g _ = 3
fun h A.E = 1 | h A.E = 2 | h _ = 3
exception X
exception Y = X
fun k X = 1 | k Y = 2 | k _ = 3
fun k2 x = let exception L exception M = L in case x of L => 1 | M => 2 | _ => 3 end
fun k3 x = let exception L in case x of L => 1 | L => 2 | _ => 3 end
fun m x = let open A in case x of E => 1 | A.E => 2 | _ => 3 end
structure T = struct exception V end
open T
fun v V = 1 | v T.V = 2 | v _ = 3
fun v2 Empty = 1 | v2 List.Empty = 2 | v2 _ = 3
fun v3 x = case x of A.E => 1

(* Datatype constructors are the same constructor whatever the path. *)
structure S = struct datatype t = C | D end
structure S2 = S
fun z S.C = 1 | z S2.C = 2 | z _ = 3

(* A datatype declared in a let, local or abstype is not visible after it. *)
fun p x = (let datatype u = C | D in () end; case x of C => 1 | _ => 2)
local datatype w = W1 | W2 in fun lw W1 = 1 end
fun lw2 W1 = 1
abstype ab = AB1 | AB2 with fun af AB1 = 1 end
fun ag AB1 = 1
fun q x = let open S in case x of C => 1 end
datatype t = P | Q
val r = (let datatype u = P | R in () end; fn P => 1)

(* A functor's parameter brings the constructors of its signature. *)
signature SIG = sig datatype t = C1 | C2 exception Bad end
functor Fn (X : SIG) = struct fun fx X.C1 = 1 fun fy X.Bad = 1 | fy X.Bad = 2 | fy _ = 3 end
functor Fo (X : SIG) = struct open X fun fx C1 = 1 end
functor Fp (X : sig datatype t = C1 | C2 end) = struct fun fx X.C1 = 1 end

(* = and <> warn only when they are the Basis's equality. *)
fun lne x y = let fun op <> (a, b) = false in x <> y end
structure N = struct fun op <> (x, y) = 1 end
fun nf x y = let open N in x <> y end
fun eq x y = x <> y
fun op <> (x, y) = true
fun ne x y = x <> y
val ne2 = op <>
