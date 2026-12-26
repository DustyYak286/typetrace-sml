(* Run-time exceptions. Each of these declarations type checks, so SML/NJ
   reports no error, but evaluating it raises, so SML/NJ prints no binding. *)
val quotient = 10 div 0;
val first = hd ([] : int list);
val rest = tl ([] : string list);
val digit = valOf (Int.fromString "seven");
val letter = String.sub ("abc", 5);
val huge = valOf Int.maxInt + 1;
exception EmptyStack;
fun pop [] = raise EmptyStack
  | pop (x :: xs) = (x, xs);
val (top, _) = pop ([] : int list);
val unfinished : int = raise Fail "not written yet";
fun sign 0 = 0
  | sign n = if n > 0 then 1 else ~1;
val noMatch = (fn 1 => "one" | 2 => "two") 3;
(* Later declarations are unaffected. A comment that names quotient or first,
   or a string that does, is not a use of them. *)
val after = 1 + 2 (* quotient *);
val label = "first";
val ok = sign ~5;
