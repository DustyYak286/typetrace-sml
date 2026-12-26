(* Mistake: a written type annotation disagrees with the code. *)
(* error *)
fun double (x : int) : string = x * 2;
(* error *)
fun id (x : 'a) : 'a = x + 1;
