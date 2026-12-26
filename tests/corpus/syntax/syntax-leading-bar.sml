(* Mistakes in clause syntax: an else-less if inside a case, and a type written as a datatype. *)
(* error *)
type color = Red | Green;
datatype color = Red | Green;
(* error *)
datatype shape = circle of real | Square of real |;
