(* Opening identity type abbreviations keeps pervasive container names printable. *)
open Array;
val cells = array (2, 7);
val contents = vector cells;
open Vector;
val values = fromList [3, 4];
val count = length values;
