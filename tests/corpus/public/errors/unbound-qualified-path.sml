(* Mistake: qualified values and types refer to missing structures or members. *)
(* error *)
val x = Missing.convert 1;
structure Box = struct val item = 1 end;
(* error *)
val y = Box.Missing.convert 1;
(* error *)
val z = Box.absent;
(* error *)
type t = Missing.item;
