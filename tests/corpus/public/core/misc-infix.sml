(* Infix declarations, op, and user-defined operators. *)
infix 6 ++;
fun (a, b) ++ (c, d) = (a + c, b + d);
val v = (1, 2) ++ (3, 4);
infixr 5 :::;
datatype 'a stack = Bottom | ::: of 'a * 'a stack;
val st = 1 ::: 2 ::: Bottom;
fun depth Bottom = 0
  | depth (_ ::: rest) = 1 + depth rest;
infix 3 |>;
fun x |> f = f x;
val piped = [1, 2, 3] |> map (fn x => x + 1) |> length;
val plus = op +;
val seven = plus (3, 4);
val consed = op :: (1, [2]);
fun op %% (a, b) = a mod b;
val m = op %% (7, 3);
nonfix ++;
val v2 = ++ ((1, 1), (2, 2));
val composed = (op o) (fn x => x + 1, fn x => x * 2) 5;
