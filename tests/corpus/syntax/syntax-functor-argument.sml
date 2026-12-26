(* Mistake: applying a functor without parentheses around its argument, or
   writing an expression right after a structure declaration without ;. *)
signature ORD = sig type t val compare : t * t -> order end;
structure IntOrd = struct type t = int val compare = Int.compare end;
functor Max (O : ORD) = struct fun max (x, y) = case O.compare (x, y) of LESS => y | _ => x end;
(* error *)
structure IntMax = Max IntOrd;
structure IntMaxFixed = Max (IntOrd);
(* error *)
structure Twice = Max (IntOrd) IntOrd;
(* error *)
structure Shown = struct val n = 1 end
print "declared Shown\n";
structure ShownFixed = struct val n = 1 end;
print "declared ShownFixed\n";
