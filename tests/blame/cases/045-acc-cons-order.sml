(* @bug "acc :: x" @fix "x :: acc"
   @mistake "swaps the operands of ::" *)
fun revAcc ([], acc) = acc
  | revAcc (x :: xs, acc) = revAcc (xs, acc :: x);
