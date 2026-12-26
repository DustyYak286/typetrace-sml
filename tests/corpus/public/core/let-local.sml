(* let and local: scoping, shadowing and helper declarations. *)
val x = 10;
val y =
  let
    val x = 3
    val z = x * 2
  in
    x + z
  end;
val stillTen = x;
fun hypotenuse (a, b) =
  let
    val a2 = a * a
    val b2 = b * b
  in
    Math.sqrt (a2 + b2)
  end;
local
  fun helper n = n * n + 1
in
  fun useHelper n = helper n + helper (n + 1)
end;
fun nested n =
  let
    val m = n + 1
  in
    let
      val k = m * 2
    in
      k - n
    end
  end;
val shadow =
  let
    val s = "outer"
    val s = size s
  in
    s + 1
  end;
