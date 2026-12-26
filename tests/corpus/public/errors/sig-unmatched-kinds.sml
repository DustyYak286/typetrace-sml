(* A structure must provide each spec with the right kind of thing: an
   exception for an exception spec, a constructor for a datatype's. *)
(* error *)
structure Raise : sig exception Stop end = struct val Stop = Fail "stop" end;

datatype answer = Stop of int;
(* error *)
structure Answer : sig exception Stop of int end = struct datatype answer = datatype answer end;

(* error *)
structure Color : sig datatype color = Red end =
  struct datatype color = Blue val Red = Blue end;

(* Missing values are reported even when their spec mentions a type the
   structure does not have; present ones are not compared then. *)
(* error *)
structure Missing : sig type t val default : t exception Bad of t end = struct end;
(* error *)
structure Present : sig type t val default : t end = struct val default = 0 end;
(* error *)
structure Arity : sig type 'a t val one : int t exception Bad of int t end =
  struct type t = int val one = 1 val Bad = 2 end;
