(* Mistake: the first structure opened changes which structure the next name denotes. *)
structure Outer = struct structure Inner = struct val amount = 2 end end;
structure Inner = struct val amount = 2.5 end;
open Outer Inner;
val whole = amount + 3;
(* error *)
val fraction = amount + 3.5;
