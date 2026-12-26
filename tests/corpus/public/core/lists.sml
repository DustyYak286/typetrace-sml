(* Recursion on lists. *)
fun len [] = 0
  | len (_ :: xs) = 1 + len xs;
fun sum [] = 0
  | sum (x :: xs) = x + sum xs;
fun append ([], ys) = ys
  | append (x :: xs, ys) = x :: append (xs, ys);
fun reverse xs =
  let
    fun go ([], acc) = acc
      | go (y :: ys, acc) = go (ys, y :: acc)
  in
    go (xs, [])
  end;
fun member (x, []) = false
  | member (x, y :: ys) = x = y orelse member (x, ys);
fun zip ([], _) = []
  | zip (_, []) = []
  | zip (x :: xs, y :: ys) = (x, y) :: zip (xs, ys);
fun lookAndSay [] = []
  | lookAndSay (x :: xs) =
      let
        fun count (y, n, []) = [n, y]
          | count (y, n, z :: zs) = if y = z then count (y, n + 1, zs) else n :: y :: lookAndSay (z :: zs)
      in
        count (x, 1, xs)
      end;
val xs = [1, 2, 3] @ [4];
val strs = ["a", "b"];
val nested = [[1], [2, 3], []];
val empty = [];
