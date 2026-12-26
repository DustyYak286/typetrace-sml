(* Recursive datatypes: natural numbers and integer lists defined by hand. *)
datatype nat = Zero | Succ of nat;
fun toInt Zero = 0
  | toInt (Succ n) = 1 + toInt n;
fun fromInt 0 = Zero
  | fromInt n = Succ (fromInt (n - 1));
fun add (Zero, m) = m
  | add (Succ n, m) = Succ (add (n, m));
fun mult (Zero, _) = Zero
  | mult (Succ n, m) = add (m, mult (n, m));
datatype intList = Nil | Cons of int * intList;
fun sum Nil = 0
  | sum (Cons (x, rest)) = x + sum rest;
fun fromList [] = Nil
  | fromList (x :: xs) = Cons (x, fromList xs);
val three = toInt (add (fromInt 1, fromInt 2));
val total = sum (fromList [1, 2, 3]);
