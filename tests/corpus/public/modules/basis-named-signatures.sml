(* Basis structures retain the names of SML/NJ's signatures. *)
structure Clock = Time;
structure Calendar = Date;
structure System = OS;
structure Process = OS.Process;
structure Paths = OS.Path;
structure Files = OS.FileSys;
structure Descriptors = OS.IO;
structure FloatInfo = IEEEReal;
structure Characters = CharVector;
structure Octets = Word8Array;
structure Matrix = Array2;
structure Packing : PACK_REAL = PackReal64Little;
structure Words : PACK_WORD = PackWord32Big;
structure Vectors : MONO_VECTOR = CharVector;
