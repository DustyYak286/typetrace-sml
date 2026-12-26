(* Mutable data: records of references, arrays and a simple bank account. *)
type account = {balance : int ref, owner : string};
fun newAccount name : account = {balance = ref 0, owner = name};
fun deposit (a : account, n) = #balance a := !(#balance a) + n;
fun balance (a : account) = !(#balance a);
val acct = newAccount "ada";
val _ = deposit (acct, 100);
val b = balance acct;
val arr = Array.array (5, 0);
val _ = Array.update (arr, 2, 42);
val elem = Array.sub (arr, 2);
val len = Array.length arr;
fun arraySum a = Array.foldl (op +) 0 a;
val total = arraySum arr;
val vec = Vector.fromList [1, 2, 3];
val third = Vector.sub (vec, 2);
val cells = map ref [1, 2, 3];
val _ = app (fn r => r := !r * 10) cells;
val values = map ! cells;
