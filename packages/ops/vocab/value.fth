\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ value: reach into any FL value (WP V1). A pipeline step can leave a number, a bool, a list or a record (the result of
\ subsolve:solve, cbor:decode and the like); these ops read one part of it, turn it into text or JSON, and count it.
\ Written in FL over the shared json words (json:parse, json:stringify, json:compact, json:null?); no primitive. The
\ path of value:get is a small grammar (see the doc of value:get and "Structured values (WP V1: value)" in the README);
\ it is read here, one code point at a time, because a path is short (at most 4096 characters).
IN: value

\ ---- reading a value ----

\ An ext value as the ops read it: a table is the list of records `table:records` gives (one record per row, keyed by
\ the column names, a null cell is null); any other ext value, and any value that is not ext, as it is. The word is a
\ primitive of this vocabulary, not `table:records`, so that value does not pull the table vocabulary and its yaml,
\ msgpack, cbor and avro bridges into a pipeline (the closure is 11 vocabularies and 56 KB of FL larger).
: _ext ( v:any -- any )
  v type "ext" = [ v ext-kind "table" = [ v value:_records ] [ v ] if ] [ v ] if ;

\ The value to work on: a str or bytes input is JSON text (bytes as strict UTF-8) and is read by the shared strict
\ parser; a table is its list of records; any other value is used as it is.
: _read ( v:any -- any )
  v type {
    "str" [ v json:parse ]
    "bytes" [ v bytes>str json:parse ]
    "ext" [ v _ext ]
    [ v ]
  } case ;

\ The tag name, with JSON null told apart from a record (null is a record underneath, see README "JSON values"): so
\ "record" means an object, and the name is also the one shown in messages.
: _kind ( v:any -- str )
  v json:null? [ "null" ] [ v type ] if ;

\ Raise E_TYPE for a value that is not a record: the core keys word refuses every other tag, and null (a record
\ underneath) is refused through an int.
: _not-object ( v:any -- )
  v json:null? [ 0 core:keys drop ] [ v core:keys drop ] if ;

\ ---- reading a path ----

: _name-start? ( c:int -- bool )
  c 95 = c 65 90 between? or c 97 122 between? or ;

: _name-char? ( c:int -- bool )
  c _name-start? c 45 = or c 48 57 between? or ;

\ The code point at i, or -1 past the end.
: _at ( codes:list i:int -- int )
  i 0 >= i codes len < and [ codes i nth ] [ -1 ] if ;

\ A malformed path: E_RANGE naming the position (0-based, in code points of the path as written).
: _bad-path ( pos:int why:str -- )
  "bad path at position " pos int>str cat ": " cat why cat fail-range ;

\ A name that starts at pos: letters, digits, _ and -, the first not a digit or -. Gives the name and the position
\ after it.
: _name ( codes:list pos:int -- str int )
  codes pos _at _name-start? not [
    pos "expected a name (a letter or _, then letters, digits, _ or -)" _bad-path
  ] when
  codes pos codes len slice [ _name-char? not ] find :> r
  r -1 = [ codes len ] [ pos r + ] if :> e
  codes pos e slice codes>str e ;

\ The position of the closing quote of a JSON string whose first character is at from: a backslash skips the next
\ character. The end of the path is returned when there is no closing quote.
: _str-end ( codes:list from:int -- int )
  from
  [ dup codes swap _at dup 34 = swap -1 = or not ]
  [ dup codes swap _at 92 = [ 2 ] [ 1 ] if + ]
  while ;

\ ["..."] with pos at the [: a JSON string literal, read by json:parse. Gives the key and the position after the ].
: _key-literal ( codes:list pos:int -- str int )
  codes pos 2 + _str-end :> e
  codes e _at 34 = not [ pos 1 + "the quoted key has no closing quote" _bad-path ] when
  codes e 1 + _at 93 = not [ e 1 + "expected ] after the quoted key" _bad-path ] when
  [ codes pos 1 + e 1 + slice codes>str json:parse ]
  [ drop pos 1 + "the quoted key is not a JSON string" _bad-path ] try
  e 2 + ;

\ [n] with pos at the [: -?(0|[1-9][0-9]*). Gives the index and the position after the ].
: _index-literal ( codes:list pos:int -- int int )
  pos 1 + :> s
  codes s _at 45 = [ s 1 + ] [ s ] if :> d
  codes d codes len slice [ dec-digit? not ] find :> r
  r -1 = [ codes len ] [ d r + ] if :> e
  e d = [ d "expected digits in the index" _bad-path ] when
  codes e _at 93 = not [ e "expected ] after the index" _bad-path ] when
  codes d e slice codes>str :> digits
  digits len 1 > digits 0 1 slice "0" = and [ d "an index has no leading zero" _bad-path ] when
  codes s e slice codes>str str>int e 1 + ;

\ A segment that starts with [ at pos: an index or a quoted key.
: _bracket ( codes:list pos:int -- any int )
  codes pos 1 + _at :> c
  {
    [ c 34 = ] [ codes pos _key-literal ]
    [ c 45 = c dec-digit? or ] [ codes pos _index-literal ]
    [ pos 1 + "expected a number or a quoted key after [" _bad-path ]
  } cond ;

\ One segment at pos: .name, [n], ["key"], or a bare name when first. Gives the segment (a str key or an int
\ index) and the position after it.
: _segment ( codes:list pos:int first:bool -- any int )
  codes pos _at :> c
  {
    [ c 46 = ] [ codes pos 1 + _name ]
    [ c 91 = ] [ codes pos _bracket ]
    [ first c _name-start? and ] [ codes pos _name ]
    [ pos "expected . or [" _bad-path ]
  } cond ;

\ The segments of a path: a list of str keys and int indexes. An optional leading $ is skipped; the empty path has
\ no segments.
: _segments ( path:str -- list )
  path str>codes :> codes
  codes len :> n
  codes 0 _at 36 = [ 1 ] [ 0 ] if :> start
  [ start [ dup n < ] [ codes swap dup start = _segment swap emit ] while drop ] collect ;

\ ---- the text of a path, for messages ----

\ Whether a key can be written as .name.
: _plain-name? ( key:str -- bool )
  key str>codes :> cs
  cs len 0 = [ false ] [ cs 0 nth _name-start? cs [ _name-char? ] all? and ] if ;

\ One segment as it is written in a canonical path.
: _seg-text ( seg:any -- str )
  seg type "int" = [ "[" seg int>str cat "]" cat ] [
    seg _plain-name? [ "." seg cat ] [ "[" seg json:compact cat "]" cat ] if
  ] if ;

\ The canonical path of a list of segments: $ then each segment.
: _render ( segs:list -- str )
  "$" segs [ _seg-text ] map "" join cat ;

\ ---- walking a path ----

\ The canonical path of the first i segments, for a message (it is built only when a step fails).
: _loc ( segs:list i:int -- str )
  segs 0 i slice _render ;

\ The element at idx of a list (a negative index counts from the end). Gives the element and true, or a message and
\ false. i is the number of segments before this one.
: _element ( items:list idx:int segs:list i:int -- any bool )
  items len :> n
  idx 0 < [ n idx + ] [ idx ] if :> j
  j 0 >= j n < and
  [ items j nth true ]
  [ "no element [" idx int>str cat "] at " cat segs i _loc cat " (length " cat n int>str cat ")" cat false ] if ;

\ The child of cur at an int index. Gives the value and true, or a message and false.
: _index ( cur:any idx:int segs:list i:int -- any bool )
  cur type "list" = [ cur idx segs i _element ] [
    "cannot read the index [" idx int>str cat "] of the " cat cur _kind cat " at " cat segs i _loc cat false
  ] if ;

\ The child of cur at a str key. Gives the value and true, or a message and false.
: _key ( cur:any key:str segs:list i:int -- any bool )
  {
    [ cur _kind "record" = not ]
    [ "cannot read the key " key json:compact cat " of the " cat cur _kind cat " at " cat segs i _loc cat false ]
    [ cur key core:has-key? not ]
    [ "no key " key json:compact cat " at " cat segs i _loc cat false ]
    [ cur key core:get true ]
  } cond ;

\ Take segment i: ( cur i segs -- cur' i' ok ). On failure cur' is the message and i is unchanged.
: _step ( cur:any i:int segs:list -- any int bool )
  segs i nth :> seg
  seg type "str" = [ cur seg segs i _key ] [ cur seg segs i _index ] if :> ok :> v
  v ok [ i 1 + ] [ i ] if ok ;

\ The part of root at the segments. Gives it and true, or the message that names the failing prefix and false.
: _walk ( root:any segs:list -- any bool )
  segs len :> n
  root 0 true
  [ dup [ over n < ] [ false ] if ]
  [ drop segs _step ]
  while
  nip ;

\ ---- the ops ----

: get ( value:any path:str[0..4096] missing:choice{error|default}=error default:str="" -- any )
  "The part of a value at a path, so a result that is a record or a list can be read. A record is indexed by key, a list by index; text (str or bytes, as strict UTF-8) is read as JSON first, so the op also works after jsonpath:query, cbor:decode or yaml:to-json. The path is an optional leading $ and then segments: a name or .name (letters, digits, _ and -, not starting with a digit or -; the first one needs no dot), [n] with an integer n (negative counts from the end, [-1] is the last element), or a JSON string literal in square brackets for a key with other characters. The empty path or $ is the whole value; examples are plaintext, items[0].name, [-1] and $.a.b. A table is read as the list of its rows, each a record keyed by the column names (a null cell is JSON null), so [0].name is the name of the first row and [-1] the last row. JSON null is returned as the null value. A malformed path is E_RANGE naming the position (counted from 0). A path that does not reach anything (a missing key, an index out of range, a key on a list, an index on a record, on a scalar or on an ext value that is not a table) is E_RANGE naming the part that failed, such as: no key plain at $; with missing set to default the text of default is returned instead. Text that is not JSON is E_COERCE." doc
  "Extractors" category
  path _segments :> segs
  value _read segs _walk :> ok :> found
  ok [ found ] [
    missing "default" = [ default ] [ found fail-range ] if
  ] if ;

META: get
  use-when "You have a record, a list or JSON text and want the part at a path, such as plaintext or items[0].name, for example the key from a solver result." ;
  param path "Where to look: an optional $, then name or .name, [n] (negative counts from the end) or a quoted key in brackets. Empty means the whole value." ;
  param missing "What to do when the path reaches nothing: stop with an error, or return the default text." ;
  param default "The text returned when missing is default and the path reaches nothing." ;
  see-also value:keys value:length value:to-text jsonpath:query ;
  link "https://www.rfc-editor.org/rfc/rfc8259" "RFC 8259: JSON" ;
  link "https://en.wikipedia.org/wiki/JSON" "JSON on Wikipedia" ;
;

: to-text ( value:any -- str )
  "The text form of any value, so it can go into a text op. A str stays as it is; bytes are read as strict UTF-8 (E_COERCE if they are not); an int, a num or a bool is written as its display form (7, 2.5, 100.0, true); a record or a list is compact JSON; JSON null is null. A table is the JSON array of its rows (the same text as table:to-json with an indent of 0). Any other value, an ext value that is not a table, or bytes inside a record or a list, is E_TYPE. The pipeline calls this op by itself where a text op receives a value that is not text." doc
  "Data format" category
  value type {
    "str" [ value ]
    "bytes" [ value bytes>str ]
    [ value _ext json:compact ]
  } case ;

META: to-text
  use-when "You have a number, a true or false value, a record or a list and need it as plain text to feed an op that works on text." ;
  see-also value:to-json value:get ;
;

: to-json ( value:any indent:int[0..8]=0 -- str )
  "A value as JSON text: compact for an indent of 0, else that many spaces per level (0 to 8). A str becomes a quoted JSON string, an int or a num a JSON number, JSON null stays null. A table is a JSON array with an object for each row, keyed by the column names (a null cell is null). Bytes anywhere in the value, an ext value that is not a table, and any other value that JSON cannot hold, is E_TYPE." doc
  "Data format" category
  value _ext indent json:stringify ;

META: to-json
  use-when "You have a record or a list, such as a solver result, and want it as JSON text to read, copy or save." ;
  param indent "Spaces per level; 0 writes one line." ;
  inverse value:from-json ;
  see-also value:to-text ;
  link "https://www.rfc-editor.org/rfc/rfc8259" "RFC 8259: JSON" ;
;

: from-json ( text:str -- any )
  "Read JSON text (strict, RFC 8259) as a value: an object becomes a record, an array a list, a string a str, a whole number an int, any other number a num, true and false a bool, and null the null value. Text that is not JSON, a repeated key or nesting deeper than 512 levels is an error (E_COERCE, or E_LIMIT_VALUE for the depth)." doc
  "Data format" category
  text json:parse ;

META: from-json
  use-when "You have JSON text and want to read it as a value, so that value:get, value:keys and value:length can reach into it." ;
  inverse value:to-json ;
  see-also value:get ;
  link "https://www.rfc-editor.org/rfc/rfc8259" "RFC 8259: JSON" ;
;

: keys ( value:any -- list )
  "The keys of a record, in order, as a list of text. Text (str or bytes) is read as JSON first, so a JSON object gives its keys. Anything that is not an object (a list, a scalar, JSON null, an ext value) is E_TYPE; a table is read as a list of records, so it has no keys itself: take a row first with value:get, as in [0], and ask that for its keys." doc
  "Extractors" category
  value _read :> v
  v _kind "record" = [ v core:keys ] [ v _not-object ] if ;

META: keys
  use-when "You have a record or a JSON object and want to know which fields it has before choosing one to read with value:get." ;
  see-also value:get value:length ;
;

: length ( value:any -- int )
  "The number of elements of a list or of keys of a record. Text (str or bytes) is read as JSON first, so a JSON array or object text is counted; a table is counted by its rows; a JSON string, a number, a bool and JSON null are E_TYPE, and so is any other value (an ext value that is not a table too)." doc
  "Extractors" category
  value _read :> v
  {
    [ v type "list" = ] [ v len ]
    [ v _kind "record" = ] [ v core:keys len ]
    [ v _not-object ]
  } cond ;

META: length
  use-when "You have a list or a record, or JSON text holding an array or an object, and want to know how many elements or fields it has." ;
  see-also value:get value:keys ;
;
