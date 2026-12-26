(* Memoization: remembering results in a table kept in a reference. *)
fun memoize f =
  let
    val table = ref []
  in
    fn x =>
      case List.find (fn (k, _) => k = x) (!table) of
        SOME (_, v) => v
      | NONE => let val v = f x in table := (x, v) :: !table; v end
  end;
val slowSquare = fn n => n * n;
val fastSquare = memoize slowSquare;
val a = fastSquare 12;
val b = fastSquare 12;
local
  val memo = Array.array (100, NONE : int option)
in
  fun fib n =
    if n < 2 then n
    else
      case Array.sub (memo, n) of
        SOME v => v
      | NONE => let val v = fib (n - 1) + fib (n - 2) in Array.update (memo, n, SOME v); v end
end;
val f40 = fib 40;
