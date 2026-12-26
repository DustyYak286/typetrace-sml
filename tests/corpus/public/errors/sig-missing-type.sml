(* Mistake: a structure does not define a type its signature requires. *)
signature SHAPE =
sig
  type shape
  val area : shape -> real
end;
(* error *)
structure Circle : SHAPE =
struct
  fun area r = 3.14 * r * r
end;
