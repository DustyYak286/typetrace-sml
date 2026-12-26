(* Functions stored in lists, tuples, records and datatypes. *)
val ops = [op +, op -, op *];
val results = map (fn f => f (6, 3)) ops;
val namedOps = [("add", op +), ("sub", op -)];
fun applyNamed (name, x, y) =
  case List.find (fn (n, _) => n = name) namedOps of
    SOME (_, f) => SOME (f (x, y))
  | NONE => NONE;
val r = applyNamed ("sub", 10, 4);
val calculator = {double = fn x => x * 2, negate = fn x => ~x};
val d = #double calculator 21;
datatype transform = T of string * (int -> int);
val transforms = [T ("inc", fn x => x + 1), T ("square", fn x => x * x)];
fun runAll x = map (fn T (name, f) => (name, f x)) transforms;
val out = runAll 4;
fun pipeline fs x = foldl (fn (f, acc) => f acc) x fs;
val p = pipeline [fn x => x + 1, fn x => x * 10] 1;
