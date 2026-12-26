(* Functions as values: fn expressions, val rec and partial application. *)
val inc = fn x => x + 1;
val add = fn (x, y) => x + y;
val addC = fn x => fn y => x + y;
val add5 = addC 5;
val eight = add5 3;
val rec fact = fn 0 => 1 | n => n * fact (n - 1);
val apply = fn (f, x) => f x;
val twelve = apply (fn n => n * 2, 6);
val isZero = fn 0 => true | _ => false;
val compose = fn (f, g) => fn x => f (g x);
val incTwice = compose (inc, inc);
val k = (fn x => fn y => x) 1;
val delayed = fn () => 2 + 3;
val forced = delayed ();
