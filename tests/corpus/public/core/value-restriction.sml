(* The value restriction: only syntactic values get polymorphic types. *)
val id = fn x => x;
val idList = map id;
val idListEta = fn xs => map id xs;
fun idListFun xs = map id xs;
val empties = [];
val noneVal = NONE;
val r = ref NONE;
val appended = [] @ [];
val pair = (fn x => x, [] : int list);
val used = idListEta [1, 2, 3];
val partial = List.filter (fn _ => true);
val partialFixed : int list -> int list = List.filter (fn _ => true);
