(* local declarations inside structures, and structure-level helper functions. *)
structure Stats =
struct
  local
    fun sum xs = foldl (op +) 0.0 xs
    fun count xs = Real.fromInt (length xs)
  in
    fun mean xs = sum xs / count xs
    fun variance xs =
      let
        val m = mean xs
      in
        sum (map (fn x => (x - m) * (x - m)) xs) / count xs
      end
  end
end;
val m = Stats.mean [1.0, 2.0, 3.0];
val v = Stats.variance [1.0, 2.0, 3.0];
structure Util =
struct
  val version = 1
  exception Invalid of string
  fun check b msg = if b then () else raise Invalid msg
end;
val _ = Util.check true "fine";
val ver = Util.version;
