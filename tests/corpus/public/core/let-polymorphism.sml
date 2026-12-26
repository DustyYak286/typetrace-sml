(* let-bound functions are polymorphic; each use gets fresh type variables. *)
fun pairUp x =
  let
    fun dup y = (y, y)
  in
    (dup x, dup "s", dup 1.5)
  end;
val p = pairUp 3;
val ids =
  let
    val id = fn z => z
  in
    (id 1, id true)
  end;
fun mapBoth (f, g) (x, y) = (f x, g y);
val both = mapBoth (fn n => n + 1, fn s => s ^ "!") (1, "a");
fun twice f x = f (f x);
val four = twice (fn n => n * 2) 1;
val shout = twice (fn s => s ^ "!") "hey";
fun applyAll fs x = map (fn f => f x) fs;
val results = applyAll [fn n => n + 1, fn n => n * n] 5;
