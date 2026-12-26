(* Bare expressions at top level are bound to it, and it can be used again. *)
3 + 4;
it * 2;
"hello" ^ " world";
size it;
[1, 2, 3];
map (fn x => x * 2) it;
(fn x => x) 5;
if true then "yes" else "no";
let val z = 10 in z * z end;
();
