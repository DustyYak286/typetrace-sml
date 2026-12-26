(* @bug "fn x => fn acc => x + acc" @fix "fn (x, acc) => x + acc"
   @mistake "gives foldl a curried function; it needs one on pairs" *)
val total = foldl (fn x => fn acc => x + acc) 0 [1, 2, 3];
