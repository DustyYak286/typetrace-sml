(* The Basis signatures: ascribing them to Basis structures, and the names
   SML/NJ prints for Basis structures and their signatures. *)
structure I : INTEGER = Int;
val x = I.fromInt 3;
val y = I.+ (x, 1);
val s = I.toString;

structure L : LIST = List;
val l = L.map (fn n => n + 1) [1, 2];
val h = L.hd;

structure O : OPTION = Option;
val o1 = O.SOME 3;
val o2 = O.map;

structure Str : STRING = String;
val e = Str.explode;
val sz = Str.size "abc";

structure C : CHAR = Char;
val up = C.toUpper #"a";

structure R : REAL = Real;
val r = R.fromInt 3;

structure M : MATH = Math;
val root = M.sqrt 2.0;

structure B : BOOL = Bool;
val notB = B.not;

structure LP : LIST_PAIR = ListPair;
val z = LP.zip ([1], [true]);

structure W : WORD = Word;
structure V : VECTOR = Vector;
structure A : ARRAY = Array;
structure T : TEXT_IO = TextIO;
structure SC : STRING_CVT = StringCvt;
structure SS : SUBSTRING = Substring;
structure Rnd : RANDOM = Random;

(* Opaque: int is abstract now. *)
structure J :> INTEGER = Int;
val j = J.fromInt 3;
val jj = J.toString j;

(* Basis structures under another name show their signature. *)
structure I2 = Int;
structure L2 = List;
structure T2 = TextIO;
structure G2 = General;
structure P2 = Control.Print;
structure Ctl = Control;
structure Cm = CM;

(* A functor over any structure with the LIST signature. *)
functor Twice (L : LIST) = struct fun twice f = L.map (L.map f) end;
structure ListTwice = Twice (List);
val doubled = ListTwice.twice (fn n => n * 2) [[1], [2, 3]];

(* A signature named after another keeps the other's name. *)
signature MY_CHAR = CHAR;
structure C3 : MY_CHAR = Char;
signature MY_LIST = LIST;
structure L3 : MY_LIST = List;
