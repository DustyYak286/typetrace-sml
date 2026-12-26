(* An exception inside a val may use the type variable scoped by that val. *)
val 'a unused = let exception Local of 'a in () end;
val 'a _ = let exception Local of 'a in Local end;
val 'a (identity : int -> int, _) = (fn x => x, let exception Local of 'a in Local end);
