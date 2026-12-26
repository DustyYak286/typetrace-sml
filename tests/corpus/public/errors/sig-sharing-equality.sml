(* Mistake: sharing a datatype whose values cannot be compared with = with
   an eqtype, which promises =. *)
(* error *)
signature MEASURE =
sig
  datatype reading = Celsius of real
  eqtype key
  sharing type reading = key
end;

(* Fine: a plain type may share with it. *)
signature MEASURE2 =
sig
  datatype reading = Celsius of real
  type key
  sharing type key = reading
end;
structure M : MEASURE2 =
struct
  datatype reading = Celsius of real
  type key = reading
end;
val r = M.Celsius 20.5;
