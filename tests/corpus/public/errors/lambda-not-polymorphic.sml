(* Mistake: a function passed as an argument has one type inside the body,
   so it cannot be used at two different types (only let-bound names are polymorphic). *)
(* error *)
fun applyBoth f = (f 1, f "one");
fun applyBothFixed (f, g) = (f 1, g "one");
val ok =
  let
    fun id x = x
  in
    (id 1, id "one")
  end;
(* error *)
val bad = (fn g => (g 1, g true)) (fn x => x);
