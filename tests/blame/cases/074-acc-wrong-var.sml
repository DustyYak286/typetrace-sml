(* @bug "xs" @nth 3 @fix "acc"
   @mistake "adds the tail where the accumulator was meant" *)
fun sumAcc ([], acc) = acc
  | sumAcc (x :: xs, acc) = sumAcc (xs, x + xs);
