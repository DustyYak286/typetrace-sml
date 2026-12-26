(* Datatypes and pattern matching. *)
datatype shape = Circle of real | Rect of real * real | Square of real;
fun area (Circle r) = Math.pi * r * r
  | area (Rect (w, h)) = w * h
  | area (Square s) = s * s;
datatype suit = Hearts | Diamonds | Clubs | Spades;
fun isRed Hearts = true
  | isRed Diamonds = true
  | isRed _ = false;
datatype itree = Leaf | Branch of itree * int * itree;
fun insert (x, Leaf) = Branch (Leaf, x, Leaf)
  | insert (x, t as Branch (l, y, r)) =
      if x < y then Branch (insert (x, l), y, r)
      else if x > y then Branch (l, y, insert (x, r))
      else t;
fun safeDiv (_, 0) = NONE
  | safeDiv (x, y) = SOME (x div y);
fun describe n =
  case safeDiv (100, n) of
    NONE => "undefined"
  | SOME q => Int.toString q;
datatype expr = Num of int | Plus of expr * expr | Times of expr * expr;
fun eval (Num n) = n
  | eval (Plus (a, b)) = eval a + eval b
  | eval (Times (a, b)) = eval a * eval b;
