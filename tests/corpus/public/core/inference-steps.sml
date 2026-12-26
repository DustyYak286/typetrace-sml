(* Small functions whose types follow from a few constraints. *)
fun f (x, y) = x + y * 2;
fun g x = if x then 1 else 0;
fun h (a, b, c) = if a = b then c else c ^ "!";
fun k f = f 3 + 1;
fun compose f g x = f (g x);
fun pipe x f = f x;
fun pairWith x y = (x, y);
fun first (x, _) = x;
fun applyTwice f = fn x => f (f x);
fun fold f z [] = z
  | fold f z (x :: xs) = f (x, fold f z xs);
fun zipWith f ([], _) = []
  | zipWith f (_, []) = []
  | zipWith f (x :: xs, y :: ys) = f (x, y) :: zipWith f (xs, ys);
fun count p [] = 0
  | count p (x :: xs) = (if p x then 1 else 0) + count p xs;
fun unzip [] = ([], [])
  | unzip ((a, b) :: rest) =
      let val (as', bs) = unzip rest in (a :: as', b :: bs) end;
