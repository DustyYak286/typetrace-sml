(* @bug "power x (n - 1)" @fix "power (x, n - 1)"
   @mistake "recursive call curried, definition tupled" *)
fun power (x, n) = if n = 0 then 1 else x * power x (n - 1);
