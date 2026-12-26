(* Records, selectors and exceptions. *)
val student = {name = "Ada", year = 3, gpa = 3.9};
fun nameOf {name, year, gpa} = name;
val y = #year student;
fun older {name : string, age : int} = {name = name, age = age + 1};
exception NotFound;
exception Invalid of string;
fun find (_, []) = raise NotFound
  | find (k, (k', v) :: rest) = if k = k' then v else find (k, rest);
fun safeFind (k, l) = SOME (find (k, l)) handle NotFound => NONE;
fun checkPos n = if n < 0 then raise Invalid "negative" else n;
val r = checkPos 3 handle Invalid msg => 0;
fun firstOr d [] = d
  | firstOr _ (x :: _) = x;
