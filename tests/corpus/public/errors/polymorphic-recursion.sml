(* Mistake: a recursive call at a different type than the function itself
   (polymorphic recursion is not allowed without annotations SML does not have). *)
datatype 'a nested = Flat of 'a | Nest of 'a list nested;
(* error *)
fun depth (Flat _) = 0
  | depth (Nest n) = 1 + depth n;
