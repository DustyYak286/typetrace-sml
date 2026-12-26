(* @bug "(1, 2)" @fix "(Num 1, Num 2)"
   @mistake "passes ints where expressions are expected" *)
datatype expr = Num of int | Plus of expr * expr;
fun eval (Num n) = n
  | eval (Plus (a, b)) = eval a + eval b;
val v = eval (Plus (1, 2));
