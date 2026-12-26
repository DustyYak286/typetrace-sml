(* Mistake: a datatype containing an abstract type does not admit equality outside abstype. *)
abstype secret = Secret of int with
  datatype parcel = Parcel of secret
  datatype envelope = Envelope of parcel
  val empty = Parcel (Secret 0)
  val sameInside = empty = empty
end;
(* error *)
fun sameParcel (left : parcel, right) = left = right;
(* error *)
fun sameEnvelope (left : envelope, right) = left = right;
