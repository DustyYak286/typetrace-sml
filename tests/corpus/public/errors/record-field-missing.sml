(* Mistake: selecting a field that the record does not have. *)
val person = {name = "Ada", age = 36};
(* error *)
val e = #email person;
fun nameOf (p : {name : string, age : int}) = #name p;
(* error *)
val n = nameOf {name = "Bob"};
