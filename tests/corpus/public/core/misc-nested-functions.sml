(* Helper functions inside let: they see outer variables and are generalized. *)
fun countMatches (target, xs) =
  let
    fun matches y = y = target
    fun loop [] = 0
      | loop (y :: ys) = (if matches y then 1 else 0) + loop ys
  in
    loop xs
  end;
fun process xs =
  let
    fun pair x = (x, x)
    val ints = map pair xs
    val strs = map pair (map Int.toString xs)
  in
    (ints, strs)
  end;
fun outer a =
  let
    fun middle b =
      let
        fun inner c = a + b + c
      in
        inner (b * 2)
      end
  in
    middle (a + 1)
  end;
val c = countMatches (2, [1, 2, 2, 3]);
val p = process [1, 2];
val o' = outer 1;
