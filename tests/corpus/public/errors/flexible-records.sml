(* Mistake: selecting a field a record does not have; #a and {a, ...} allow other fields. *)
(* error *)
val a = #a {b = 1};
val a2 = #a {a = 1, b = 2};
(* error *)
val third = #3 (1, 2);
val second = #2 (1, 2);
(* error *)
val c = case {b = 1} of {a, ...} => a;
val c2 = case {a = 1, b = 2} of {a, ...} => a;
