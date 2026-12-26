(* Equality on monomorphic arrays and byte vectors calls polyEqual. *)
fun sameChars (x : CharArray.array) = x = x;
fun sameBytes (x : Word8Array.array) = x = x;
fun sameVector (x : Word8Vector.vector) = x = x;
fun sameMatrix (x : int Array2.array) = x = x;
