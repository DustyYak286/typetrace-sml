(* Red-black trees: insertion with rebalancing keeps the color invariants. *)
datatype color = Red | Black;
datatype 'a rbt = E | T of color * 'a rbt * 'a * 'a rbt;
fun balance (Black, T (Red, T (Red, a, x, b), y, c), z, d) = T (Red, T (Black, a, x, b), y, T (Black, c, z, d))
  | balance (Black, T (Red, a, x, T (Red, b, y, c)), z, d) = T (Red, T (Black, a, x, b), y, T (Black, c, z, d))
  | balance (Black, a, x, T (Red, T (Red, b, y, c), z, d)) = T (Red, T (Black, a, x, b), y, T (Black, c, z, d))
  | balance (Black, a, x, T (Red, b, y, T (Red, c, z, d))) = T (Red, T (Black, a, x, b), y, T (Black, c, z, d))
  | balance (c, l, v, r) = T (c, l, v, r);
fun insert cmp (x, t) =
  let
    fun ins E = T (Red, E, x, E)
      | ins (s as T (c, l, y, r)) =
          case cmp (x, y) of
            LESS => balance (c, ins l, y, r)
          | GREATER => balance (c, l, y, ins r)
          | EQUAL => s
    val T (_, l, y, r) = ins t
  in
    T (Black, l, y, r)
  end;
fun member cmp (x, E) = false
  | member cmp (x, T (_, l, y, r)) =
      case cmp (x, y) of
        LESS => member cmp (x, l)
      | GREATER => member cmp (x, r)
      | EQUAL => true;
val t = foldl (fn (x, acc) => insert Int.compare (x, acc)) E [5, 2, 8, 1, 9];
val has8 = member Int.compare (8, t);
