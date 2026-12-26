(* Basics: literals, arithmetic, if, tuples, let. *)
val n = 3 + 4 * 2;
val r = 3.0 / 2.0;
val s = "hello" ^ " " ^ "world";
val c = #"a";
val b = n > 5 andalso not (s = "");
val pair = (n, s);
val triple = (1, true, "x");
fun square (x : int) : int = x * x;
fun abs' x = if x < 0 then ~x else x;
fun diagonal (w, h) = Math.sqrt (w * w + h * h);
fun sumTo n = if n = 0 then 0 else n + sumTo (n - 1);
val area =
  let
    val w = 3
    val h = 4
  in
    w * h
  end;
fun max3 (a, b, c) = Int.max (a, Int.max (b, c));
val u = ();
val total = real n + r;
