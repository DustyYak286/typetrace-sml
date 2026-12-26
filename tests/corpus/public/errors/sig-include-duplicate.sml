(* Mistake: include brings a name the signature specifies again. *)
signature SHOW = sig type t val show : t -> string end;

(* error *)
signature PRINTABLE = sig include SHOW val show : t -> unit end;

(* error *)
signature TWICE = sig include SHOW SHOW end;

(* An abstract type may come again through include: it is the same type. *)
signature ORDERED = sig type t val less : t * t -> bool include SHOW end;
structure IntOrdered : ORDERED =
struct
  type t = int
  fun less (a : int, b) = a < b
  val show = Int.toString
end;
val s = IntOrdered.show 3;
