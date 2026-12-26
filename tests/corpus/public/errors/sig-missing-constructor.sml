(* Mistake: the signature promises a datatype's constructors, but the
   structure only gives the type. *)
datatype color = Red | Green;

(* error *)
structure Paint : sig datatype color = datatype color end =
struct
  type color = color
end;

(* error *)
structure Shape : sig datatype shape = Dot | Line of int end where type shape = int =
struct
  type shape = int
end;

structure Fine : sig datatype color = datatype color end =
struct
  datatype color = datatype color
end;
val g = Fine.Green;
