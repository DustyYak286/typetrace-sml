(* Mutually recursive functions declared together with and. *)
fun even 0 = true
  | even n = odd (n - 1)
and odd 0 = false
  | odd n = even (n - 1);
fun evens [] = []
  | evens (x :: xs) = x :: odds xs
and odds [] = []
  | odds (_ :: xs) = evens xs;
fun countDown 0 = [0]
  | countDown n = n :: countUp (n - 1)
and countUp 0 = [0]
  | countUp n = countDown (n - 1) @ [n];
val e = even 10;
val picked = evens [1, 2, 3, 4, 5];
