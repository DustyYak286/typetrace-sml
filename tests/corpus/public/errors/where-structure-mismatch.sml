(* where S = T: S must have exactly T's types. *)
signature COEFF = sig type t val zero : t end;
structure IntCoeff = struct type t = int val zero = 0 end;
signature POLY = sig structure C : COEFF type poly val const : C.t -> poly end;

(* error *)
structure BoolPoly : POLY where C = IntCoeff =
struct
  structure C = struct type t = bool val zero = false end
  type poly = bool list
  fun const c = [c]
end;

(* error *)
signature BAD = POLY where D = IntCoeff;
(* error *)
signature WORSE = POLY where C = IntCoef;
val ok = 1;
