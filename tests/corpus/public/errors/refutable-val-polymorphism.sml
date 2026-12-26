(* Mistake: a val pattern that can fail keeps its bindings from being polymorphic. *)
val (identity, duplicate :: remaining) = (fn value => value, [fn value => (value, value)]);
(* error *)
val (result, _) = identity (duplicate "sample");
val SOME optional = SOME (fn value => value);
(* error *)
val number = optional 8;
datatype 'a wrap = Wrap of 'a;
val Wrap wrapped = Wrap (fn value => value);
val both = (wrapped 4, wrapped true);
