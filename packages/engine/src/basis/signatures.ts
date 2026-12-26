/**
 * The Basis signatures SML/NJ's top level binds (INTEGER, LIST, ...), as
 * SML/NJ 110.99.3 prints them (`signature X = INTEGER;`), and the signature
 * each Basis structure is ascribed. modules/basis-signatures.ts builds them
 * into the initial environment.
 *
 * Specs that mention types this checker does not model (IntInf.int,
 * IEEEReal.*, Word64.word, IO.buffer_mode, ...) are left out when the
 * signature is built, as structures.ts leaves them out of the structures.
 *
 * Some signatures have another name of their own, which SML/NJ prints: LIST
 * is LIST_2015, so `structure L : LIST = List` prints `structure L :
 * LIST_2015?` (the `?` because no signature LIST_2015 is bound).
 */
export interface BasisSignature {
  /** The name SML/NJ binds it to at top level. */
  readonly name: string;
  /** Its own name, which SML/NJ prints (`signature X = LIST` prints `signature LIST_2015 = ...`). */
  readonly own: string;
  /** Its specs, as SML/NJ prints them. */
  readonly specs: string;
}

export const BASIS_SIGNATURES: readonly BasisSignature[] = [
  {
    name: 'IEEE_REAL',
    own: 'IEEE_REAL',
    specs: `
exception Unordered
  datatype real_order = EQUAL | GREATER | LESS | UNORDERED
  datatype float_class = INF | NAN | NORMAL | SUBNORMAL | ZERO
  datatype rounding_mode = TO_NEAREST | TO_NEGINF | TO_POSINF | TO_ZERO
  val setRoundingMode : rounding_mode -> unit
  val getRoundingMode : unit -> rounding_mode
  type decimal_approx = {class:float_class, digits:int list, exp:int, sign:bool}
  val toString : decimal_approx -> string
  val scan : (char,'a) StringCvt.reader -> (decimal_approx,'a) StringCvt.reader
  val fromString : string -> decimal_approx option
`,
  },
  {
    name: 'PACK_REAL',
    own: 'PACK_REAL',
    specs: `
type real
  val bytesPerElem : int
  val isBigEndian : bool
  val toBytes : real -> Word8Vector.vector
  val fromBytes : Word8Vector.vector -> real
  val subVec : Word8Vector.vector * int -> real
  val subArr : Word8Array.array * int -> real
  val update : Word8Array.array * int * real -> unit
`,
  },
  {
    name: 'PACK_WORD',
    own: 'PACK_WORD',
    specs: `
val bytesPerElem : int
  val isBigEndian : bool
  val subVec : Word8Vector.vector * int -> Word64.word
  val subVecX : Word8Vector.vector * int -> Word64.word
  val subArr : Word8Array.array * int -> Word64.word
  val subArrX : Word8Array.array * int -> Word64.word
  val update : Word8Array.array * int * Word64.word -> unit
`,
  },
  {
    name: 'TIME',
    own: 'TIME',
    specs: `
eqtype time
  exception Time
  val zeroTime : time
  val fromReal : real -> time
  val toReal : time -> real
  val toSeconds : time -> IntInf.int
  val fromSeconds : IntInf.int -> time
  val toMilliseconds : time -> IntInf.int
  val fromMilliseconds : IntInf.int -> time
  val toMicroseconds : time -> IntInf.int
  val fromMicroseconds : IntInf.int -> time
  val toNanoseconds : time -> IntInf.int
  val fromNanoseconds : IntInf.int -> time
  val + : time * time -> time
  val - : time * time -> time
  val compare : time * time -> order
  val < : time * time -> bool
  val <= : time * time -> bool
  val > : time * time -> bool
  val >= : time * time -> bool
  val now : unit -> time
  val toString : time -> string
  val fromString : string -> time option
  val fmt : int -> time -> string
  val scan : (char,'a) StringCvt.reader -> (time,'a) StringCvt.reader
`,
  },
  {
    name: 'DATE',
    own: 'DATE',
    specs: `
datatype weekday = Fri | Mon | Sat | Sun | Thu | Tue | Wed
  datatype month = Apr | Aug | Dec | Feb | Jan | Jul | Jun | Mar | May | Nov | Oct | Sep
  type date
  exception Date
  val year : date -> int
  val month : date -> month
  val day : date -> int
  val hour : date -> int
  val minute : date -> int
  val second : date -> int
  val weekDay : date -> weekday
  val yearDay : date -> int
  val isDst : date -> bool option
  val offset : date -> Time.time option
  val localOffset : unit -> Time.time
  val date : {day:int, hour:int, minute:int, month:month, offset:Time.time option, second:int, year:int} -> date
  val fromTimeLocal : Time.time -> date
  val fromTimeUniv : Time.time -> date
  val toTime : date -> Time.time
  val toString : date -> string
  val fmt : string -> date -> string
  val fromString : string -> date option
  val scan : (char,'a) StringCvt.reader -> (date,'a) StringCvt.reader
  val compare : date * date -> order
`,
  },
  {
    name: 'OS',
    own: 'OS',
    specs: `
type syserror
  val errorName : syserror -> string
  val syserror : string -> syserror option
  val errorMsg : syserror -> string
  exception SysErr of string * syserror option
  structure FileSys : sig
                        type dirstream
                        val openDir : string -> dirstream
                        val readDir : dirstream -> string option
                        val rewindDir : dirstream -> unit
                        val closeDir : dirstream -> unit
                        val chDir : string -> unit
                        val getDir : unit -> string
                        val mkDir : string -> unit
                        val rmDir : string -> unit
                        val isDir : string -> bool
                        val isLink : string -> bool
                        val readLink : string -> string
                        val fullPath : string -> string
                        val realPath : string -> string
                        val fileSize : string -> Int64.int
                        val modTime : string -> Time.time
                        val setTime : string * Time.time option -> unit
                        val remove : string -> unit
                        val rename : {new:string, old:string} -> unit
                        datatype access_mode = A_EXEC | A_READ | A_WRITE
                        val access : string * access_mode list -> bool
                        val tmpName : unit -> string
                        eqtype file_id
                        val fileId : string -> file_id
                        val hash : file_id -> word
                        val compare : file_id * file_id -> order
                      end
  structure Path :
    sig
      exception Path
      exception InvalidArc
      val parentArc : string
      val currentArc : string
      val fromString : string -> {arcs:string list, isAbs:bool, vol:string}
      val toString : {arcs:string list, isAbs:bool, vol:string} -> string
      val validVolume : {isAbs:bool, vol:string} -> bool
      val getVolume : string -> string
      val getParent : string -> string
      val splitDirFile : string -> {dir:string, file:string}
      val joinDirFile : {dir:string, file:string} -> string
      val dir : string -> string
      val file : string -> string
      val splitBaseExt : string -> {base:string, ext:string option}
      val joinBaseExt : {base:string, ext:string option} -> string
      val base : string -> string
      val ext : string -> string option
      val mkCanonical : string -> string
      val isCanonical : string -> bool
      val mkAbsolute : {path:string, relativeTo:string} -> string
      val mkRelative : {path:string, relativeTo:string} -> string
      val isAbsolute : string -> bool
      val isRelative : string -> bool
      val isRoot : string -> bool
      val concat : string * string -> string
      val fromUnixPath : string -> string
      val toUnixPath : string -> string
    end
  structure Process : sig
                        eqtype status
                        val success : status
                        val failure : status
                        val isSuccess : status -> bool
                        val system : string -> status
                        val atExit : (unit -> unit) -> unit
                        val exit : status -> 'a
                        val terminate : status -> 'a
                        val getEnv : string -> string option
                        val sleep : Time.time -> unit
                      end
  structure IO : sig
                   eqtype iodesc
                   eqtype iodesc_kind
                   val hash : iodesc -> word
                   val compare : iodesc * iodesc -> order
                   val kind : iodesc -> iodesc_kind
                   structure Kind : sig
                                      val file : iodesc_kind
                                      val dir : iodesc_kind
                                      val symlink : iodesc_kind
                                      val tty : iodesc_kind
                                      val pipe : iodesc_kind
                                      val socket : iodesc_kind
                                      val device : iodesc_kind
                                    end
                   type poll_desc
                   type poll_info
                   val pollDesc : iodesc -> poll_desc option
                   val pollToIODesc : poll_desc -> iodesc
                   exception Poll
                   val pollIn : poll_desc -> poll_desc
                   val pollOut : poll_desc -> poll_desc
                   val pollPri : poll_desc -> poll_desc
                   val poll : poll_desc list * Time.time option -> poll_info list
                   val isIn : poll_info -> bool
                   val isOut : poll_info -> bool
                   val isPri : poll_info -> bool
                   val infoToPollDesc : poll_info -> poll_desc
                 end
`,
  },
  {
    name: 'OS_PROCESS',
    own: 'OS_PROCESS',
    specs: `
eqtype status
  val success : status
  val failure : status
  val isSuccess : status -> bool
  val system : string -> status
  val atExit : (unit -> unit) -> unit
  val exit : status -> 'a
  val terminate : status -> 'a
  val getEnv : string -> string option
  val sleep : Time.time -> unit
`,
  },
  {
    name: 'OS_PATH',
    own: 'OS_PATH',
    specs: `
exception Path
  exception InvalidArc
  val parentArc : string
  val currentArc : string
  val fromString : string -> {arcs:string list, isAbs:bool, vol:string}
  val toString : {arcs:string list, isAbs:bool, vol:string} -> string
  val validVolume : {isAbs:bool, vol:string} -> bool
  val getVolume : string -> string
  val getParent : string -> string
  val splitDirFile : string -> {dir:string, file:string}
  val joinDirFile : {dir:string, file:string} -> string
  val dir : string -> string
  val file : string -> string
  val splitBaseExt : string -> {base:string, ext:string option}
  val joinBaseExt : {base:string, ext:string option} -> string
  val base : string -> string
  val ext : string -> string option
  val mkCanonical : string -> string
  val isCanonical : string -> bool
  val mkAbsolute : {path:string, relativeTo:string} -> string
  val mkRelative : {path:string, relativeTo:string} -> string
  val isAbsolute : string -> bool
  val isRelative : string -> bool
  val isRoot : string -> bool
  val concat : string * string -> string
  val fromUnixPath : string -> string
  val toUnixPath : string -> string
`,
  },
  {
    name: 'OS_FILE_SYS',
    own: 'OS_FILE_SYS',
    specs: `
type dirstream
  val openDir : string -> dirstream
  val readDir : dirstream -> string option
  val rewindDir : dirstream -> unit
  val closeDir : dirstream -> unit
  val chDir : string -> unit
  val getDir : unit -> string
  val mkDir : string -> unit
  val rmDir : string -> unit
  val isDir : string -> bool
  val isLink : string -> bool
  val readLink : string -> string
  val fullPath : string -> string
  val realPath : string -> string
  val fileSize : string -> Int64.int
  val modTime : string -> Time.time
  val setTime : string * Time.time option -> unit
  val remove : string -> unit
  val rename : {new:string, old:string} -> unit
  datatype access_mode = A_EXEC | A_READ | A_WRITE
  val access : string * access_mode list -> bool
  val tmpName : unit -> string
  eqtype file_id
  val fileId : string -> file_id
  val hash : file_id -> word
  val compare : file_id * file_id -> order
`,
  },
  {
    name: 'OS_IO',
    own: 'OS_IO',
    specs: `
eqtype iodesc
  eqtype iodesc_kind
  val hash : iodesc -> word
  val compare : iodesc * iodesc -> order
  val kind : iodesc -> iodesc_kind
  structure Kind : sig
                     val file : iodesc_kind
                     val dir : iodesc_kind
                     val symlink : iodesc_kind
                     val tty : iodesc_kind
                     val pipe : iodesc_kind
                     val socket : iodesc_kind
                     val device : iodesc_kind
                   end
  type poll_desc
  type poll_info
  val pollDesc : iodesc -> poll_desc option
  val pollToIODesc : poll_desc -> iodesc
  exception Poll
  val pollIn : poll_desc -> poll_desc
  val pollOut : poll_desc -> poll_desc
  val pollPri : poll_desc -> poll_desc
  val poll : poll_desc list * Time.time option -> poll_info list
  val isIn : poll_info -> bool
  val isOut : poll_info -> bool
  val isPri : poll_info -> bool
  val infoToPollDesc : poll_info -> poll_desc
`,
  },
  {
    name: 'MONO_VECTOR',
    own: 'MONO_VECTOR_2015',
    specs: `
type vector
  type elem
  val maxLen : int
  val fromList : elem list -> vector
  val tabulate : int * (int -> elem) -> vector
  val length : vector -> int
  val sub : vector * int -> elem
  val concat : vector list -> vector
  val update : vector * int * elem -> vector
  val appi : (int * elem -> unit) -> vector -> unit
  val app : (elem -> unit) -> vector -> unit
  val mapi : (int * elem -> elem) -> vector -> vector
  val map : (elem -> elem) -> vector -> vector
  val foldli : (int * elem * 'a -> 'a) -> 'a -> vector -> 'a
  val foldri : (int * elem * 'a -> 'a) -> 'a -> vector -> 'a
  val foldl : (elem * 'a -> 'a) -> 'a -> vector -> 'a
  val foldr : (elem * 'a -> 'a) -> 'a -> vector -> 'a
  val findi : (int * elem -> bool) -> vector -> (int * elem) option
  val find : (elem -> bool) -> vector -> elem option
  val exists : (elem -> bool) -> vector -> bool
  val all : (elem -> bool) -> vector -> bool
  val collate : (elem * elem -> order) -> vector * vector -> order
  val toList : vector -> elem list
  val append : vector * elem -> vector
  val prepend : elem * vector -> vector
`,
  },
  {
    name: 'MONO_ARRAY',
    own: 'MONO_ARRAY_2015',
    specs: `
eqtype array
  type elem
  type vector
  val maxLen : int
  val array : int * elem -> array
  val fromList : elem list -> array
  val tabulate : int * (int -> elem) -> array
  val length : array -> int
  val sub : array * int -> elem
  val update : array * int * elem -> unit
  val vector : array -> vector
  val copy : {di:int, dst:array, src:array} -> unit
  val copyVec : {di:int, dst:array, src:vector} -> unit
  val appi : (int * elem -> unit) -> array -> unit
  val app : (elem -> unit) -> array -> unit
  val modifyi : (int * elem -> elem) -> array -> unit
  val modify : (elem -> elem) -> array -> unit
  val foldli : (int * elem * 'a -> 'a) -> 'a -> array -> 'a
  val foldri : (int * elem * 'a -> 'a) -> 'a -> array -> 'a
  val foldl : (elem * 'a -> 'a) -> 'a -> array -> 'a
  val foldr : (elem * 'a -> 'a) -> 'a -> array -> 'a
  val findi : (int * elem -> bool) -> array -> (int * elem) option
  val find : (elem -> bool) -> array -> elem option
  val exists : (elem -> bool) -> array -> bool
  val all : (elem -> bool) -> array -> bool
  val collate : (elem * elem -> order) -> array * array -> order
  val toList : array -> elem list
  val fromVector : vector -> array
  val toVector : array -> vector
`,
  },
  {
    name: 'VECTOR_SLICE',
    own: 'VECTOR_SLICE_2018',
    specs: `
type 'a slice
  val length : 'a slice -> int
  val sub : 'a slice * int -> 'a
  val full : 'a vector -> 'a slice
  val slice : 'a vector * int * int option -> 'a slice
  val subslice : 'a slice * int * int option -> 'a slice
  val base : 'a slice -> 'a vector * int * int
  val vector : 'a slice -> 'a vector
  val concat : 'a slice list -> 'a vector
  val isEmpty : 'a slice -> bool
  val getItem : 'a slice -> ('a * 'a slice) option
  val appi : (int * 'a -> unit) -> 'a slice -> unit
  val app : ('a -> unit) -> 'a slice -> unit
  val mapi : (int * 'a -> 'b) -> 'a slice -> 'b vector
  val map : ('a -> 'b) -> 'a slice -> 'b vector
  val foldli : (int * 'a * 'b -> 'b) -> 'b -> 'a slice -> 'b
  val foldri : (int * 'a * 'b -> 'b) -> 'b -> 'a slice -> 'b
  val foldl : ('a * 'b -> 'b) -> 'b -> 'a slice -> 'b
  val foldr : ('a * 'b -> 'b) -> 'b -> 'a slice -> 'b
  val findi : (int * 'a -> bool) -> 'a slice -> (int * 'a) option
  val find : ('a -> bool) -> 'a slice -> 'a option
  val exists : ('a -> bool) -> 'a slice -> bool
  val all : ('a -> bool) -> 'a slice -> bool
  val collate : ('a * 'a -> order) -> 'a slice * 'a slice -> order
  val triml : int -> 'a slice -> 'a slice
  val trimr : int -> 'a slice -> 'a slice
  val splitAt : 'a slice * int -> 'a slice * 'a slice
  val getVec : 'a slice * int -> ('a vector * 'a slice) option
`,
  },
  {
    name: 'ARRAY_SLICE',
    own: 'ARRAY_SLICE_2018',
    specs: `
type 'a slice
  val length : 'a slice -> int
  val sub : 'a slice * int -> 'a
  val update : 'a slice * int * 'a -> unit
  val full : 'a array -> 'a slice
  val slice : 'a array * int * int option -> 'a slice
  val subslice : 'a slice * int * int option -> 'a slice
  val base : 'a slice -> 'a array * int * int
  val vector : 'a slice -> 'a vector
  val copy : {di:int, dst:'a array, src:'a slice} -> unit
  val copyVec : {di:int, dst:'a array, src:'a VectorSlice.slice} -> unit
  val isEmpty : 'a slice -> bool
  val getItem : 'a slice -> ('a * 'a slice) option
  val appi : (int * 'a -> unit) -> 'a slice -> unit
  val app : ('a -> unit) -> 'a slice -> unit
  val modifyi : (int * 'a -> 'a) -> 'a slice -> unit
  val modify : ('a -> 'a) -> 'a slice -> unit
  val foldli : (int * 'a * 'b -> 'b) -> 'b -> 'a slice -> 'b
  val foldri : (int * 'a * 'b -> 'b) -> 'b -> 'a slice -> 'b
  val foldl : ('a * 'b -> 'b) -> 'b -> 'a slice -> 'b
  val foldr : ('a * 'b -> 'b) -> 'b -> 'a slice -> 'b
  val findi : (int * 'a -> bool) -> 'a slice -> (int * 'a) option
  val find : ('a -> bool) -> 'a slice -> 'a option
  val exists : ('a -> bool) -> 'a slice -> bool
  val all : ('a -> bool) -> 'a slice -> bool
  val collate : ('a * 'a -> order) -> 'a slice * 'a slice -> order
  val triml : int -> 'a slice -> 'a slice
  val trimr : int -> 'a slice -> 'a slice
  val splitAt : 'a slice * int -> 'a slice * 'a slice
  val getVec : 'a slice * int -> ('a vector * 'a slice) option
`,
  },
  {
    name: 'MONO_VECTOR_SLICE',
    own: 'MONO_VECTOR_SLICE_2018',
    specs: `
type elem
  type vector
  type slice
  val length : slice -> int
  val sub : slice * int -> elem
  val full : vector -> slice
  val slice : vector * int * int option -> slice
  val subslice : slice * int * int option -> slice
  val base : slice -> vector * int * int
  val vector : slice -> vector
  val concat : slice list -> vector
  val isEmpty : slice -> bool
  val getItem : slice -> (elem * slice) option
  val appi : (int * elem -> unit) -> slice -> unit
  val app : (elem -> unit) -> slice -> unit
  val mapi : (int * elem -> elem) -> slice -> vector
  val map : (elem -> elem) -> slice -> vector
  val foldli : (int * elem * 'a -> 'a) -> 'a -> slice -> 'a
  val foldri : (int * elem * 'a -> 'a) -> 'a -> slice -> 'a
  val foldl : (elem * 'a -> 'a) -> 'a -> slice -> 'a
  val foldr : (elem * 'a -> 'a) -> 'a -> slice -> 'a
  val findi : (int * elem -> bool) -> slice -> (int * elem) option
  val find : (elem -> bool) -> slice -> elem option
  val exists : (elem -> bool) -> slice -> bool
  val all : (elem -> bool) -> slice -> bool
  val collate : (elem * elem -> order) -> slice * slice -> order
  val triml : int -> slice -> slice
  val trimr : int -> slice -> slice
  val splitAt : slice * int -> slice * slice
  val getVec : slice * int -> (vector * slice) option
`,
  },
  {
    name: 'MONO_ARRAY_SLICE',
    own: 'MONO_ARRAY_SLICE_2018',
    specs: `
type elem
  type array
  type slice
  type vector
  type vector_slice
  val length : slice -> int
  val sub : slice * int -> elem
  val update : slice * int * elem -> unit
  val full : array -> slice
  val slice : array * int * int option -> slice
  val subslice : slice * int * int option -> slice
  val base : slice -> array * int * int
  val vector : slice -> vector
  val copy : {di:int, dst:array, src:slice} -> unit
  val copyVec : {di:int, dst:array, src:vector_slice} -> unit
  val isEmpty : slice -> bool
  val getItem : slice -> (elem * slice) option
  val appi : (int * elem -> unit) -> slice -> unit
  val app : (elem -> unit) -> slice -> unit
  val modifyi : (int * elem -> elem) -> slice -> unit
  val modify : (elem -> elem) -> slice -> unit
  val foldli : (int * elem * 'a -> 'a) -> 'a -> slice -> 'a
  val foldri : (int * elem * 'a -> 'a) -> 'a -> slice -> 'a
  val foldl : (elem * 'a -> 'a) -> 'a -> slice -> 'a
  val foldr : (elem * 'a -> 'a) -> 'a -> slice -> 'a
  val findi : (int * elem -> bool) -> slice -> (int * elem) option
  val find : (elem -> bool) -> slice -> elem option
  val exists : (elem -> bool) -> slice -> bool
  val all : (elem -> bool) -> slice -> bool
  val collate : (elem * elem -> order) -> slice * slice -> order
  val triml : int -> slice -> slice
  val trimr : int -> slice -> slice
  val splitAt : slice * int -> slice * slice
  val getVec : slice * int -> (vector * slice) option
`,
  },
  {
    name: 'ARRAY2',
    own: 'ARRAY2',
    specs: `
eqtype 'a array
  type 'a region = {base:'a array, col:int, ncols:int option, nrows:int option, row:int}
  datatype traversal = ColMajor | RowMajor
  val array : int * int * 'a -> 'a array
  val fromList : 'a list list -> 'a array
  val tabulate : traversal -> int * int * (int * int -> 'a) -> 'a array
  val sub : 'a array * int * int -> 'a
  val update : 'a array * int * int * 'a -> unit
  val dimensions : 'a array -> int * int
  val nCols : 'a array -> int
  val nRows : 'a array -> int
  val row : 'a array * int -> 'a vector
  val column : 'a array * int -> 'a vector
  val copy : {dst:'a array, dst_col:int, dst_row:int, src:'a region} -> unit
  val appi : traversal -> (int * int * 'a -> unit) -> 'a region -> unit
  val app : traversal -> ('a -> unit) -> 'a array -> unit
  val modifyi : traversal -> (int * int * 'a -> 'a) -> 'a region -> unit
  val modify : traversal -> ('a -> 'a) -> 'a array -> unit
  val foldi : traversal -> (int * int * 'a * 'b -> 'b) -> 'b -> 'a region -> 'b
  val fold : traversal -> ('a * 'b -> 'b) -> 'b -> 'a array -> 'b
`,
  },
  {
    name: 'COMMAND_LINE',
    own: 'COMMAND_LINE',
    specs: `
val name : unit -> string
  val arguments : unit -> string list
`,
  },
  {
    name: 'BYTE',
    own: 'BYTE',
    specs: `
val byteToChar : Word8.word -> char
  val charToByte : char -> Word8.word
  val bytesToString : Word8Vector.vector -> string
  val stringToBytes : string -> Word8Vector.vector
  val unpackStringVec : Word8VectorSlice.slice -> string
  val unpackString : Word8ArraySlice.slice -> string
  val packString : Word8Array.array * int * substring -> unit
`,
  },
  {
    name: 'IO',
    own: 'IO',
    specs: `
exception Io of {cause:exn, function:string, name:string}
  exception BlockingNotSupported
  exception NonblockingNotSupported
  exception RandomAccessNotSupported
  exception TerminatedStream
  exception ClosedStream
  datatype buffer_mode = BLOCK_BUF | LINE_BUF | NO_BUF
`,
  },
  {
    name: 'GENERAL',
    own: 'GENERAL',
    specs: `
  type unit
  type exn
  exception Bind
  exception Match
  exception Subscript
  exception Size
  exception Overflow
  exception Chr
  exception Div
  exception Domain
  exception Span
  exception Fail of string
  datatype order = EQUAL | GREATER | LESS
  val ! : 'a ref -> 'a
  val := : 'a ref * 'a -> unit
  val o : ('a -> 'c) * ('b -> 'a) -> 'b -> 'c
  val before : 'a * unit -> 'a
  val ignore : 'a -> unit
  val exnName : exn -> string
  val exnMessage : exn -> string
`,
  },
  {
    name: 'STRING_CVT',
    own: 'STRING_CVT',
    specs: `
  datatype radix = BIN | DEC | HEX | OCT
  datatype realfmt = EXACT | FIX of int option | GEN of int option | SCI of int option
  type ('a,'b) reader = 'b -> ('a * 'b) option
  val padLeft : char -> int -> string -> string
  val padRight : char -> int -> string -> string
  val splitl : (char -> bool) -> (char,'a) reader -> 'a -> string * 'a
  val takel : (char -> bool) -> (char,'a) reader -> 'a -> string
  val dropl : (char -> bool) -> (char,'a) reader -> 'a -> 'a
  val skipWS : (char,'a) reader -> 'a -> 'a
  type cs
  val scanString : ((char,cs) reader -> ('a,cs) reader) -> string -> 'a option
`,
  },
  {
    name: 'MATH',
    own: 'MATH_2022',
    specs: `
  type real
  val pi : real
  val e : real
  val sqrt : real -> real
  val sin : real -> real
  val cos : real -> real
  val tan : real -> real
  val asin : real -> real
  val acos : real -> real
  val atan : real -> real
  val atan2 : real * real -> real
  val exp : real -> real
  val pow : real * real -> real
  val ln : real -> real
  val log10 : real -> real
  val sinh : real -> real
  val cosh : real -> real
  val tanh : real -> real
  val tau : real
`,
  },
  {
    name: 'INTEGER',
    own: 'INTEGER',
    specs: `
  eqtype int
  val precision : Int.int option
  val minInt : int option
  val maxInt : int option
  val toLarge : int -> IntInf.int
  val fromLarge : IntInf.int -> int
  val toInt : int -> Int.int
  val fromInt : Int.int -> int
  val ~ : int -> int
  val + : int * int -> int
  val - : int * int -> int
  val * : int * int -> int
  val div : int * int -> int
  val mod : int * int -> int
  val quot : int * int -> int
  val rem : int * int -> int
  val min : int * int -> int
  val max : int * int -> int
  val abs : int -> int
  val sign : int -> Int.int
  val sameSign : int * int -> bool
  val > : int * int -> bool
  val >= : int * int -> bool
  val < : int * int -> bool
  val <= : int * int -> bool
  val compare : int * int -> order
  val toString : int -> string
  val fromString : string -> int option
  val scan : StringCvt.radix -> (char,'a) StringCvt.reader -> (int,'a) StringCvt.reader
  val fmt : StringCvt.radix -> int -> string
`,
  },
  {
    name: 'REAL',
    own: 'REAL_2022',
    specs: `
  type real
  val radix : int
  val precision : int
  val maxFinite : real
  val minPos : real
  val minNormalPos : real
  val posInf : real
  val negInf : real
  val + : real * real -> real
  val - : real * real -> real
  val * : real * real -> real
  val / : real * real -> real
  val rem : real * real -> real
  val *+ : real * real * real -> real
  val *- : real * real * real -> real
  val ~ : real -> real
  val abs : real -> real
  val min : real * real -> real
  val max : real * real -> real
  val sign : real -> int
  val signBit : real -> bool
  val sameSign : real * real -> bool
  val copySign : real * real -> real
  val compare : real * real -> order
  val compareReal : real * real -> IEEEReal.real_order
  val < : real * real -> bool
  val <= : real * real -> bool
  val > : real * real -> bool
  val >= : real * real -> bool
  val == : real * real -> bool
  val != : real * real -> bool
  val ?= : real * real -> bool
  val unordered : real * real -> bool
  val isFinite : real -> bool
  val isNan : real -> bool
  val isNormal : real -> bool
  val class : real -> IEEEReal.float_class
  val toManExp : real -> {exp:int, man:real}
  val fromManExp : {exp:int, man:real} -> real
  val split : real -> {frac:real, whole:real}
  val realMod : real -> real
  val nextAfter : real * real -> real
  val checkFloat : real -> real
  val realFloor : real -> real
  val realCeil : real -> real
  val realTrunc : real -> real
  val realRound : real -> real
  val floor : real -> int
  val ceil : real -> int
  val trunc : real -> int
  val round : real -> int
  val toInt : IEEEReal.rounding_mode -> real -> int
  val toLargeInt : IEEEReal.rounding_mode -> real -> IntInf.int
  val fromInt : int -> real
  val fromLargeInt : IntInf.int -> real
  val fmt : StringCvt.realfmt -> real -> string
  val toString : real -> string
  val scan : (char,'a) StringCvt.reader -> (real,'a) StringCvt.reader
  val fromString : string -> real option
  val toLarge : real -> Real64.real
  val fromLarge : IEEEReal.rounding_mode -> Real64.real -> real
  val toDecimal : real -> IEEEReal.decimal_approx
  val fromDecimal : IEEEReal.decimal_approx -> real option
  structure Math : sig
    type real = real
    val pi : real
    val e : real
    val sqrt : real -> real
    val sin : real -> real
    val cos : real -> real
    val tan : real -> real
    val asin : real -> real
    val acos : real -> real
    val atan : real -> real
    val atan2 : real * real -> real
    val exp : real -> real
    val pow : real * real -> real
    val ln : real -> real
    val log10 : real -> real
    val sinh : real -> real
    val cosh : real -> real
    val tanh : real -> real
    val tau : real
  end
`,
  },
  {
    name: 'CHAR',
    own: 'CHAR',
    specs: `
  eqtype char
  eqtype string
  val chr : int -> char
  val ord : char -> int
  val minChar : char
  val maxChar : char
  val maxOrd : int
  val pred : char -> char
  val succ : char -> char
  val < : char * char -> bool
  val <= : char * char -> bool
  val > : char * char -> bool
  val >= : char * char -> bool
  val compare : char * char -> order
  val scan : (char,'a) StringCvt.reader -> (char,'a) StringCvt.reader
  val fromString : String.string -> char option
  val toString : char -> String.string
  val fromCString : String.string -> char option
  val toCString : char -> String.string
  val contains : string -> char -> bool
  val notContains : string -> char -> bool
  val isLower : char -> bool
  val isUpper : char -> bool
  val isDigit : char -> bool
  val isAlpha : char -> bool
  val isHexDigit : char -> bool
  val isAlphaNum : char -> bool
  val isPrint : char -> bool
  val isSpace : char -> bool
  val isPunct : char -> bool
  val isGraph : char -> bool
  val isCntrl : char -> bool
  val isAscii : char -> bool
  val toUpper : char -> char
  val toLower : char -> char
`,
  },
  {
    name: 'STRING',
    own: 'STRING_2015',
    specs: `
  eqtype char
  eqtype string
  val maxSize : int
  val size : string -> int
  val sub : string * int -> char
  val str : char -> string
  val extract : string * int * int option -> string
  val substring : string * int * int -> string
  val ^ : string * string -> string
  val concat : string list -> string
  val concatWith : string -> string list -> string
  val implode : char list -> string
  val explode : string -> char list
  val map : (char -> char) -> string -> string
  val translate : (char -> string) -> string -> string
  val tokens : (char -> bool) -> string -> string list
  val fields : (char -> bool) -> string -> string list
  val isPrefix : string -> string -> bool
  val isSubstring : string -> string -> bool
  val isSuffix : string -> string -> bool
  val compare : string * string -> order
  val collate : (char * char -> order) -> string * string -> order
  val < : string * string -> bool
  val <= : string * string -> bool
  val > : string * string -> bool
  val >= : string * string -> bool
  val toString : string -> String.string
  val scan : (char,'a) StringCvt.reader -> (string,'a) StringCvt.reader
  val fromString : String.string -> string option
  val toCString : string -> String.string
  val fromCString : String.string -> string option
  val rev : string -> string
  val implodeRev : char list -> string
  val concatWithMap : string -> ('a -> string) -> 'a list -> string
`,
  },
  {
    name: 'SUBSTRING',
    own: 'SUBSTRING',
    specs: `
  eqtype char
  eqtype string
  type substring
  val sub : substring * int -> char
  val size : substring -> int
  val base : substring -> string * int * int
  val extract : string * int * int option -> substring
  val substring : string * int * int -> substring
  val full : string -> substring
  val string : substring -> string
  val isEmpty : substring -> bool
  val getc : substring -> (char * substring) option
  val first : substring -> char option
  val triml : int -> substring -> substring
  val trimr : int -> substring -> substring
  val slice : substring * int * int option -> substring
  val concat : substring list -> string
  val concatWith : string -> substring list -> string
  val explode : substring -> char list
  val isPrefix : string -> substring -> bool
  val isSubstring : string -> substring -> bool
  val isSuffix : string -> substring -> bool
  val compare : substring * substring -> order
  val collate : (char * char -> order) -> substring * substring -> order
  val splitl : (char -> bool) -> substring -> substring * substring
  val splitr : (char -> bool) -> substring -> substring * substring
  val splitAt : substring * int -> substring * substring
  val dropl : (char -> bool) -> substring -> substring
  val dropr : (char -> bool) -> substring -> substring
  val takel : (char -> bool) -> substring -> substring
  val taker : (char -> bool) -> substring -> substring
  val position : string -> substring -> substring * substring
  val span : substring * substring -> substring
  val translate : (char -> string) -> substring -> string
  val tokens : (char -> bool) -> substring -> substring list
  val fields : (char -> bool) -> substring -> substring list
  val app : (char -> unit) -> substring -> unit
  val foldl : (char * 'a -> 'a) -> 'a -> substring -> 'a
  val foldr : (char * 'a -> 'a) -> 'a -> substring -> 'a
`,
  },
  {
    name: 'BOOL',
    own: 'BOOL',
    specs: `
  datatype bool = datatype bool
  val not : bool -> bool
  val toString : bool -> string
  val fromString : string -> bool option
  val scan : (char,'a) StringCvt.reader -> (bool,'a) StringCvt.reader
`,
  },
  {
    name: 'LIST',
    own: 'LIST_2015',
    specs: `
  datatype list = datatype list
  exception Empty
  val null : 'a list -> bool
  val hd : 'a list -> 'a
  val tl : 'a list -> 'a list
  val last : 'a list -> 'a
  val getItem : 'a list -> ('a * 'a list) option
  val nth : 'a list * int -> 'a
  val take : 'a list * int -> 'a list
  val drop : 'a list * int -> 'a list
  val length : 'a list -> int
  val rev : 'a list -> 'a list
  val @ : 'a list * 'a list -> 'a list
  val concat : 'a list list -> 'a list
  val revAppend : 'a list * 'a list -> 'a list
  val app : ('a -> unit) -> 'a list -> unit
  val map : ('a -> 'b) -> 'a list -> 'b list
  val mapPartial : ('a -> 'b option) -> 'a list -> 'b list
  val find : ('a -> bool) -> 'a list -> 'a option
  val filter : ('a -> bool) -> 'a list -> 'a list
  val partition : ('a -> bool) -> 'a list -> 'a list * 'a list
  val foldr : ('a * 'b -> 'b) -> 'b -> 'a list -> 'b
  val foldl : ('a * 'b -> 'b) -> 'b -> 'a list -> 'b
  val exists : ('a -> bool) -> 'a list -> bool
  val all : ('a -> bool) -> 'a list -> bool
  val tabulate : int * (int -> 'a) -> 'a list
  val collate : ('a * 'a -> order) -> 'a list * 'a list -> order
  val unfoldl : ('a -> ('b * 'a) option) -> 'a -> 'b list
  val unfoldr : ('a -> ('b * 'a) option) -> 'a -> 'b list
  val reduce : ('a * 'a -> 'a) -> 'a -> 'a list -> 'a
  val appi : (int * 'a -> unit) -> 'a list -> unit
  val mapi : (int * 'a -> 'b) -> 'a list -> 'b list
  val mapPartiali : (int * 'a -> 'b option) -> 'a list -> 'b list
  val foldli : (int * 'a * 'b -> 'b) -> 'b -> 'a list -> 'b
  val foldri : (int * 'a * 'b -> 'b) -> 'b -> 'a list -> 'b
  val findi : (int * 'a -> bool) -> 'a list -> (int * 'a) option
  val revMap : ('a -> 'b) -> 'a list -> 'b list
  val revMapi : (int * 'a -> 'b) -> 'a list -> 'b list
  val revMapPartial : ('a -> 'b option) -> 'a list -> 'b list
  val revMapPartiali : (int * 'a -> 'b option) -> 'a list -> 'b list
  val concatMap : ('a -> 'b list) -> 'a list -> 'b list
  val concatMapi : (int * 'a -> 'b list) -> 'a list -> 'b list
  val foldMapl : ('a * 'c -> 'c) -> ('b -> 'a) -> 'c -> 'b list -> 'c
  val foldMapr : ('a * 'c -> 'c) -> ('b -> 'a) -> 'c -> 'b list -> 'c
  val splitAt : 'a list * int -> 'a list * 'a list
  val update : 'a list * int * 'a -> 'a list
  val sub : 'a list * int -> 'a
`,
  },
  {
    name: 'LIST_PAIR',
    own: 'LIST_PAIR_2015',
    specs: `
  exception UnequalLengths
  val zip : 'a list * 'b list -> ('a * 'b) list
  val zipEq : 'a list * 'b list -> ('a * 'b) list
  val unzip : ('a * 'b) list -> 'a list * 'b list
  val map : ('a * 'b -> 'c) -> 'a list * 'b list -> 'c list
  val mapEq : ('a * 'b -> 'c) -> 'a list * 'b list -> 'c list
  val app : ('a * 'b -> unit) -> 'a list * 'b list -> unit
  val appEq : ('a * 'b -> unit) -> 'a list * 'b list -> unit
  val foldl : ('a * 'b * 'c -> 'c) -> 'c -> 'a list * 'b list -> 'c
  val foldr : ('a * 'b * 'c -> 'c) -> 'c -> 'a list * 'b list -> 'c
  val foldlEq : ('a * 'b * 'c -> 'c) -> 'c -> 'a list * 'b list -> 'c
  val foldrEq : ('a * 'b * 'c -> 'c) -> 'c -> 'a list * 'b list -> 'c
  val all : ('a * 'b -> bool) -> 'a list * 'b list -> bool
  val allEq : ('a * 'b -> bool) -> 'a list * 'b list -> bool
  val exists : ('a * 'b -> bool) -> 'a list * 'b list -> bool
  val appi : (int * 'a * 'b -> unit) -> 'a list * 'b list -> unit
  val appiEq : (int * 'a * 'b -> unit) -> 'a list * 'b list -> unit
  val mapi : (int * 'a * 'b -> 'c) -> 'a list * 'b list -> 'c list
  val mapiEq : (int * 'a * 'b -> 'c) -> 'a list * 'b list -> 'c list
  val mapPartial : ('a * 'b -> 'c option) -> 'a list * 'b list -> 'c list
  val mapPartialEq : ('a * 'b -> 'c option) -> 'a list * 'b list -> 'c list
  val mapPartiali : (int * 'a * 'b -> 'c option) -> 'a list * 'b list -> 'c list
  val mapPartialiEq : (int * 'a * 'b -> 'c option) -> 'a list * 'b list -> 'c list
  val foldli : (int * 'a * 'b * 'c -> 'c) -> 'c -> 'a list * 'b list -> 'c
  val foldliEq : (int * 'a * 'b * 'c -> 'c) -> 'c -> 'a list * 'b list -> 'c
  val foldri : (int * 'a * 'b * 'c -> 'c) -> 'c -> 'a list * 'b list -> 'c
  val foldriEq : (int * 'a * 'b * 'c -> 'c) -> 'c -> 'a list * 'b list -> 'c
  val unzipMap : ('a -> 'b * 'c) -> 'a list -> 'b list * 'c list
  val unzipMapi : (int * 'a -> 'b * 'c) -> 'a list -> 'b list * 'c list
  val find : ('a * 'b -> bool) -> 'a list * 'b list -> ('a * 'b) option
  val findi : (int * 'a * 'b -> bool) -> 'a list * 'b list -> (int * 'a * 'b) option
`,
  },
  {
    name: 'OPTION',
    own: 'OPTION_2015',
    specs: `
  datatype 'a option = NONE | SOME of 'a
  exception Option
  val getOpt : 'a option * 'a -> 'a
  val isSome : 'a option -> bool
  val valOf : 'a option -> 'a
  val filter : ('a -> bool) -> 'a -> 'a option
  val join : 'a option option -> 'a option
  val app : ('a -> unit) -> 'a option -> unit
  val map : ('a -> 'b) -> 'a option -> 'b option
  val mapPartial : ('a -> 'b option) -> 'a option -> 'b option
  val compose : ('a -> 'c) * ('b -> 'a option) -> 'b -> 'c option
  val composePartial : ('a -> 'c option) * ('b -> 'a option) -> 'b -> 'c option
  val isNone : 'a option -> bool
  val fold : ('a * 'b -> 'b) -> 'b -> 'a option -> 'b
`,
  },
  {
    name: 'WORD',
    own: 'WORD_2016',
    specs: `
  eqtype word
  val wordSize : int
  val toLarge : word -> Word64.word
  val toLargeX : word -> Word64.word
  val fromLarge : Word64.word -> word
  val toLargeWord : word -> Word64.word
  val toLargeWordX : word -> Word64.word
  val fromLargeWord : Word64.word -> word
  val toLargeInt : word -> IntInf.int
  val toLargeIntX : word -> IntInf.int
  val fromLargeInt : IntInf.int -> word
  val toInt : word -> int
  val toIntX : word -> int
  val fromInt : int -> word
  val orb : word * word -> word
  val xorb : word * word -> word
  val andb : word * word -> word
  val notb : word -> word
  val << : word * Word.word -> word
  val >> : word * Word.word -> word
  val ~>> : word * Word.word -> word
  val + : word * word -> word
  val - : word * word -> word
  val * : word * word -> word
  val div : word * word -> word
  val mod : word * word -> word
  val compare : word * word -> order
  val > : word * word -> bool
  val >= : word * word -> bool
  val < : word * word -> bool
  val <= : word * word -> bool
  val ~ : word -> word
  val min : word * word -> word
  val max : word * word -> word
  val scan : StringCvt.radix -> (char,'a) StringCvt.reader -> (word,'a) StringCvt.reader
  val fromString : string -> word option
  val fmt : StringCvt.radix -> word -> string
  val toString : word -> string
  val popCount : word -> int
`,
  },
  {
    name: 'VECTOR',
    own: 'VECTOR_2015',
    specs: `
  eqtype 'a vector
  val maxLen : int
  val fromList : 'a list -> 'a vector
  val tabulate : int * (int -> 'a) -> 'a vector
  val length : 'a vector -> int
  val sub : 'a vector * int -> 'a
  val update : 'a vector * int * 'a -> 'a vector
  val concat : 'a vector list -> 'a vector
  val appi : (int * 'a -> unit) -> 'a vector -> unit
  val app : ('a -> unit) -> 'a vector -> unit
  val mapi : (int * 'a -> 'b) -> 'a vector -> 'b vector
  val map : ('a -> 'b) -> 'a vector -> 'b vector
  val foldli : (int * 'a * 'b -> 'b) -> 'b -> 'a vector -> 'b
  val foldri : (int * 'a * 'b -> 'b) -> 'b -> 'a vector -> 'b
  val foldl : ('a * 'b -> 'b) -> 'b -> 'a vector -> 'b
  val foldr : ('a * 'b -> 'b) -> 'b -> 'a vector -> 'b
  val findi : (int * 'a -> bool) -> 'a vector -> (int * 'a) option
  val find : ('a -> bool) -> 'a vector -> 'a option
  val exists : ('a -> bool) -> 'a vector -> bool
  val all : ('a -> bool) -> 'a vector -> bool
  val collate : ('a * 'a -> order) -> 'a vector * 'a vector -> order
  val toList : 'a vector -> 'a list
  val append : 'a vector * 'a -> 'a vector
  val prepend : 'a * 'a vector -> 'a vector
`,
  },
  {
    name: 'ARRAY',
    own: 'ARRAY_2015',
    specs: `
  type 'a array
  type 'a vector
  val maxLen : int
  val array : int * 'a -> 'a array
  val fromList : 'a list -> 'a array
  val tabulate : int * (int -> 'a) -> 'a array
  val length : 'a array -> int
  val sub : 'a array * int -> 'a
  val update : 'a array * int * 'a -> unit
  val vector : 'a array -> 'a vector
  val copy : {di:int, dst:'a array, src:'a array} -> unit
  val copyVec : {di:int, dst:'a array, src:'a vector} -> unit
  val appi : (int * 'a -> unit) -> 'a array -> unit
  val app : ('a -> unit) -> 'a array -> unit
  val modifyi : (int * 'a -> 'a) -> 'a array -> unit
  val modify : ('a -> 'a) -> 'a array -> unit
  val foldli : (int * 'a * 'b -> 'b) -> 'b -> 'a array -> 'b
  val foldri : (int * 'a * 'b -> 'b) -> 'b -> 'a array -> 'b
  val foldl : ('a * 'b -> 'b) -> 'b -> 'a array -> 'b
  val foldr : ('a * 'b -> 'b) -> 'b -> 'a array -> 'b
  val findi : (int * 'a -> bool) -> 'a array -> (int * 'a) option
  val find : ('a -> bool) -> 'a array -> 'a option
  val exists : ('a -> bool) -> 'a array -> bool
  val all : ('a -> bool) -> 'a array -> bool
  val collate : ('a * 'a -> order) -> 'a array * 'a array -> order
  val toList : 'a array -> 'a list
  val fromVector : 'a vector -> 'a array
  val toVector : 'a array -> 'a vector
`,
  },
  {
    name: 'TEXT_IO',
    own: 'TEXT_IO',
    specs: `
  type vector = string
  type elem = char
  type instream
  type outstream
  val input : instream -> vector
  val input1 : instream -> elem option
  val inputN : instream * int -> vector
  val inputAll : instream -> vector
  val canInput : instream * int -> int option
  val lookahead : instream -> elem option
  val closeIn : instream -> unit
  val endOfStream : instream -> bool
  val output : outstream * vector -> unit
  val output1 : outstream * elem -> unit
  val flushOut : outstream -> unit
  val closeOut : outstream -> unit
  structure StreamIO : sig
    type vector = string
    type elem = char
    type reader
    type writer
    type instream
    type outstream
    type pos
    type out_pos
    val input : instream -> vector * instream
    val input1 : instream -> (elem * instream) option
    val inputN : instream * int -> vector * instream
    val inputAll : instream -> vector * instream
    val canInput : instream * int -> int option
    val closeIn : instream -> unit
    val endOfStream : instream -> bool
    val mkInstream : reader * vector -> instream
    val getReader : instream -> reader * vector
    val filePosIn : instream -> pos
    val output : outstream * vector -> unit
    val output1 : outstream * elem -> unit
    val flushOut : outstream -> unit
    val closeOut : outstream -> unit
    val setBufferMode : outstream * IO.buffer_mode -> unit
    val getBufferMode : outstream -> IO.buffer_mode
    val mkOutstream : writer * IO.buffer_mode -> outstream
    val getWriter : outstream -> writer * IO.buffer_mode
    val getPosOut : outstream -> out_pos
    val setPosOut : out_pos -> unit
    val filePosOut : out_pos -> pos
    val inputLine : instream -> (string * instream) option
    val outputSubstr : outstream * substring -> unit
  end
  val mkInstream : StreamIO.instream -> instream
  val getInstream : instream -> StreamIO.instream
  val setInstream : instream * StreamIO.instream -> unit
  val getPosOut : outstream -> StreamIO.out_pos
  val setPosOut : outstream * StreamIO.out_pos -> unit
  val mkOutstream : StreamIO.outstream -> outstream
  val getOutstream : outstream -> StreamIO.outstream
  val setOutstream : outstream * StreamIO.outstream -> unit
  val inputLine : instream -> string option
  val outputSubstr : outstream * substring -> unit
  val openIn : string -> instream
  val openString : string -> instream
  val openOut : string -> outstream
  val openAppend : string -> outstream
  val stdIn : instream
  val stdOut : outstream
  val stdErr : outstream
  val print : string -> unit
  val scanStream : ((elem,StreamIO.instream) StringCvt.reader -> ('a,StreamIO.instream) StringCvt.reader) -> instream -> 'a option
`,
  },
  {
    name: 'RANDOM',
    own: 'RANDOM',
    specs: `
  type rand
  val rand : int * int -> rand
  val toString : rand -> string
  val fromString : string -> rand
  val randInt : rand -> int
  val randNat : rand -> int
  val randReal : rand -> real
  val randRange : int * int -> rand -> int
`,
  },
  // SML/NJ's CONTROL and CM are much larger (compiler controls, CM's
  // libraries and servers); here are the parts the checker's Control and CM
  // have, in SML/NJ's order. The rest would be left out anyway.
  {
    name: 'CONTROL',
    own: 'CONTROL',
    specs: `
  structure Print : sig
    val printDepth : int ref
    val printLength : int ref
    val stringDepth : int ref
    val intinfDepth : int ref
    val printLoop : bool ref
    val signatures : int ref
    val printOpens : bool ref
    val out : {flush:unit -> unit, say:string -> unit} ref
    val linewidth : int ref
    val say : string -> unit
    val flush : unit -> unit
  end
  val debugging : bool ref
  val printWarnings : bool ref
  val primaryPrompt : string ref
  val secondaryPrompt : string ref
  val polyEqWarn : bool ref
`,
  },
  {
    name: 'CM',
    own: 'CM',
    specs: `
  val autoload : string -> bool
  val make : string -> bool
  val recomp : string -> bool
  val stabilize : bool -> string -> bool
  val load_plugin : string -> bool
  val cm_dir_arc : string
  val redump_heap : string -> unit
`,
  },
];

/**
 * The signature SML/NJ shows for each Basis structure (`structure I = Int`
 * prints `structure I : INTEGER`): a top-level signature name, or the name
 * of one that is not bound (`PRINTCONTROL`). `refined` marks a structure
 * whose signature is that one with `where type`s (SML/NJ prints `TEXT_IO?`).
 * Structures not listed (General) print their contents.
 */
export const STRUCTURE_SIGNATURES: Readonly<
  Record<string, { readonly sig: string; readonly refined?: boolean; readonly unbound?: boolean }>
> = {
  IEEEReal: { sig: 'IEEE_REAL' },
  Time: { sig: 'TIME' },
  Date: { sig: 'DATE' },
  OS: { sig: 'OS' },
  'OS.Process': { sig: 'OS_PROCESS' },
  'OS.Path': { sig: 'OS_PATH' },
  'OS.FileSys': { sig: 'OS_FILE_SYS' },
  'OS.IO': { sig: 'OS_IO' },
  CharVector: { sig: 'MONO_VECTOR', refined: true },
  CharArray: { sig: 'MONO_ARRAY', refined: true },
  Word8Vector: { sig: 'MONO_VECTOR', refined: true },
  Word8Array: { sig: 'MONO_ARRAY', refined: true },
  VectorSlice: { sig: 'VECTOR_SLICE', refined: true },
  ArraySlice: { sig: 'ARRAY_SLICE', refined: true },
  CharVectorSlice: { sig: 'MONO_VECTOR_SLICE', refined: true },
  CharArraySlice: { sig: 'MONO_ARRAY_SLICE', refined: true },
  Word8VectorSlice: { sig: 'MONO_VECTOR_SLICE', refined: true },
  Word8ArraySlice: { sig: 'MONO_ARRAY_SLICE', refined: true },
  Array2: { sig: 'ARRAY2' },
  CommandLine: { sig: 'COMMAND_LINE' },
  Byte: { sig: 'BYTE' },
  PackWord32Little: { sig: 'PACK_WORD' },
  PackWord32Big: { sig: 'PACK_WORD' },
  IO: { sig: 'IO' },
  FixedInt: { sig: 'INTEGER' },
  StringCvt: { sig: 'STRING_CVT' },
  Math: { sig: 'MATH' },
  Int: { sig: 'INTEGER' },
  Real: { sig: 'REAL' },
  'Real.Math': { sig: 'MATH' },
  Char: { sig: 'CHAR' },
  String: { sig: 'STRING' },
  Substring: { sig: 'SUBSTRING' },
  Bool: { sig: 'BOOL' },
  List: { sig: 'LIST' },
  ListPair: { sig: 'LIST_PAIR' },
  Option: { sig: 'OPTION' },
  Word: { sig: 'WORD' },
  Vector: { sig: 'VECTOR' },
  Array: { sig: 'ARRAY' },
  TextIO: { sig: 'TEXT_IO', refined: true },
  Random: { sig: 'RANDOM' },
  Control: { sig: 'CONTROL' },
  'Control.Print': { sig: 'PRINTCONTROL', unbound: true },
  CM: { sig: 'CM' },
};
