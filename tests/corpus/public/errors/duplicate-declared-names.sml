(* Mistake: names declared together (with and, withtype, or in one list)
   must all be different. *)
(* error *)
datatype shape = Circle of real and figure = Circle of int;
(* error *)
datatype tree = Leaf and tree = Node of tree * tree;
(* error *)
datatype item = Item of entry withtype item = int * string and entry = string;
(* error *)
datatype suit = Hearts | Spades | Hearts;
(* error *)
type point = real * real and point = int * int;
(* error *)
exception Missing and Missing of string;
(* error *)
val total = 0 and total = 1;
(* error *)
fun even 0 = true | even n = odd (n - 1)
and odd 0 = false | odd n = even (n - 1)
and even _ = false;
(* error *)
val rec loop = fn x => loop x and loop = fn y => y;
(* error *)
datatype ('a, 'a) pair = Pair of 'a * 'a;
(* error *)
type ('k, 'k) table = ('k * 'k) list;
datatype ok = A | B and fine = C | D;
