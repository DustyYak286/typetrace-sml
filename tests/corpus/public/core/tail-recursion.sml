(* Tail recursion with accumulators. *)
fun factAcc (0, acc) = acc
  | factAcc (n, acc) = factAcc (n - 1, n * acc);
fun fact n = factAcc (n, 1);
fun revAcc ([], acc) = acc
  | revAcc (x :: xs, acc) = revAcc (xs, x :: acc);
fun rev' xs = revAcc (xs, []);
fun sumAcc [] acc = acc
  | sumAcc (x :: xs) acc = sumAcc xs (acc + x);
fun lengthAcc (xs : 'a list) : int =
  let
    fun go ([], n) = n
      | go (_ :: rest, n) = go (rest, n + 1)
  in
    go (xs, 0)
  end;
fun fibIter n =
  let
    fun loop (0, a, _) = a
      | loop (k, a, b) = loop (k - 1, b, a + b)
  in
    loop (n, 0, 1)
  end;
val f10 = fact 10;
val r = rev' [1, 2, 3];
val s = sumAcc [1, 2, 3] 0;
