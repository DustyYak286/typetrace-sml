(* Vectors: SML/NJ writes them #[1, 2, 3], in expressions and patterns. *)
val v = #[1, 2, 3];
val empty = #[];
val nested = [#[1], #[]];
val pairs = #[(1, "one"), (2, "two")];
val fns = #[fn x => x];
val fromList = Vector.fromList [1.0, 2.0];
val fromVector = vector [#"a", #"b"];
val size = Vector.length v;
val second = Vector.sub (v, 1);
fun sum2 #[x, y] = x + y
  | sum2 _ = 0;
fun isEmpty #[] = true
  | isEmpty _ = false;
fun first (#[a, _] : string vector) = a
  | first _ = "";
val answer = case #[42] of #[x] => x | _ => 0;
val r : int vector = #[];
val cell = ref #[];
