(* Mistake: a spec gives a type the wrong number of type arguments, or
   names a type its structure does not have. SML/NJ names the type by where
   it was defined. *)
signature TABLE = sig
  type 'a table
  val empty : 'a table
end;
(* error *)
signature TABLE2 = sig type 'a table val empty : table end;
(* error *)
signature MAYBE = sig val find : int -> (int, string) option end;
structure Shapes = struct datatype shape = Circle of real type area = real end;
open Shapes;
(* error *)
signature SHAPES = sig val all : int shape list end;
(* error *)
signature AREAS = sig val total : real Shapes.area end;
(* error *)
signature MISSING = sig val volume : Shapes.volume end;
signature FIXED = sig val all : shape list val total : Shapes.area end;
