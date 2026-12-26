(* Exceptions: declaring, raising, handling, carrying values, and Basis exceptions. *)
exception Negative;
exception TooBig of int;
exception Parse of string * int;
fun check n = if n < 0 then raise Negative else if n > 100 then raise TooBig n else n;
fun safeCheck n = check n handle Negative => 0 | TooBig m => m div 2;
val a = safeCheck ~5;
val b = safeCheck 300;
fun describe e =
  case e of
    Negative => "negative"
  | TooBig n => "too big: " ^ Int.toString n
  | Parse (s, i) => s ^ " at " ^ Int.toString i
  | _ => "other";
val d = describe (TooBig 7);
val safeHd = (fn xs => hd xs handle Empty => 0) [];
val safeDiv = (10 div 0) handle Div => ~1;
val safeSub = String.sub ("abc", 10) handle Subscript => #"?";
val failMsg = (raise Fail "boom") handle Fail msg => msg;
exception Alias = TooBig;
val viaAlias = (raise Alias 3) handle TooBig n => n;
fun anyType () : 'a = raise Negative;
val e : exn = Parse ("x", 1);
