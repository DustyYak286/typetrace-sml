(* Mistake: a functor argument names a structure that does not exist. *)
functor Read (X : sig type t val value : t end) = struct val value = X.value end;
(* error *)
structure Broken = Read (Absent);
structure Good = Read (struct type t = int val value = 1 end);
