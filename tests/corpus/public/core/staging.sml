(* Functions that return functions: closures and staged computation. *)
fun adder n = fn x => x + n;
val add3 = adder 3;
fun multiplier n = fn x => x * n;
val triple = multiplier 3;
fun makeCounter start = fn step => start + step;
fun staged x =
  let
    val expensive = x * x
  in
    fn y => expensive + y
  end;
val s = staged 10;
val a = s 1;
val b = s 2;
fun lookupFn [] = (fn _ => NONE)
  | lookupFn ((k, v) :: rest) =
      let val restFn = lookupFn rest in fn key => if key = k then SOME v else restFn key end;
val table = lookupFn [(1, "one"), (2, "two")];
val two = table 2;
fun derivative f = fn x => (f (x + 0.001) - f x) / 0.001;
val slope = derivative (fn x => x * x) 3.0;
