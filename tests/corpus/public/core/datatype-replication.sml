(* datatype t = datatype u gives an existing datatype a second name. The
   new name has the same constructors: the original ones, even when a later
   datatype has reused their names. *)

datatype suit = Hearts | Spades;
datatype card = Hearts | Joker;

(* Hearts now means card's Hearts, but suit's constructors are copied. *)
datatype colour = datatype suit;

val h = Hearts;
val s = Spades;

datatype 'a tree = Leaf | Node of 'a tree * 'a * 'a tree;
datatype forest = datatype tree;

val t = Node (Leaf, "x", Leaf);

datatype answer = datatype bool;
val yes : answer = true;

datatype base = datatype StringCvt.radix;
val sixteen = HEX;
