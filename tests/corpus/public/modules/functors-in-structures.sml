(* SML/NJ accepts functor declarations inside structures and local, and
   applies them by a long name (A.F). The REPL prints them as <fctsig>. *)
structure Make =
struct
  functor Pair (X : sig type t val x : t end) : sig type u val y : u end =
  struct
    type u = X.t * X.t
    val y = (X.x, X.x)
  end
  val version = 1
end;

structure P = Make.Pair (struct type t = int val x = 3 end);
val p = P.y;

structure Two =
struct
  functor F (X : sig end) = struct val a = 1 end
  and G (Y : sig type t end) = struct type v = Y.t list end
  structure H = G (struct type t = bool end)
end;

structure L = Two.G (struct type t = string end);

local
  functor Count (X : sig val n : int end) = struct val next = X.n + 1 end
in
  structure C = Count (struct val n = 41 end)
end;

val c = C.next;

(* open brings the functors into scope too. *)
structure Q = struct open Make structure R = Pair (struct type t = bool val x = true end) end;
open Two;
structure M = F (struct end);

(* Functors inside a functor's body. *)
functor Outer (X : sig end) = struct functor Inner (Y : sig end) = struct val z = 0 end end;
structure O = Outer (struct end);
structure I = O.Inner (struct end);

(* After Outer is applied, Inner's types are the argument's: z is an int
   list (SML/NJ still prints it X.t list inside the structure). *)
functor Outer2 (X : sig type t val x : t end) =
struct
  functor Inner (Y : sig val y : X.t end) : sig val z : X.t list end =
  struct val z = [X.x, Y.y] end
end;
structure O2 = Outer2 (struct type t = int val x = 3 end);
structure I2 = O2.Inner (struct val y = 4 end);
val z = I2.z;
val sum = List.foldl op+ 0 I2.z;

(* A datatype of Outer3's body is new at each application, also for Inner. *)
functor Outer3 (X : sig end) =
struct
  datatype d = D of int
  functor Inner (Y : sig end) = struct val v = D 1 end
end;
structure O3 = Outer3 (struct end);
structure I3 = O3.Inner (struct end);
val v = I3.v;
val n = case I3.v of O3.D k => k;
