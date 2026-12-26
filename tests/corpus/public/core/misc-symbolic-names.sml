(* Symbolic names where SML allows them: record labels, type constructors,
   = made nonfix, and fixity precedences written as any integer constant. *)
val r = {+ = 1, * = "times", :: = [2]};
val plus = # + r;
val {:: = rest, ...} = r;
fun times (x : {* : string, + : int}) = # * x ^ "!";
type ++ = int;
val n : ++ = 3;
type 'a ** = 'a * 'a;
val pair : string ** = ("a", "b");
datatype <=> = Cmp of order;
val c : <=> = Cmp LESS;
infix 01 +++;
fun a +++ b = a + b + 1;
infixr 0x7 ***;
fun a *** b = a * b;
val p = 2 *** 3 +++ 4;
nonfix =;
val same = = (1, 1);
infix 4 =;
val back = 1 = 1;
val chain = true andalso false andalso true orelse false orelse true;
