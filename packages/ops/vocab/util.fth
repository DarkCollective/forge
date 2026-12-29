\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ util: shared FL helpers for the operation vocabularies. This vocabulary is internal (it is in
\ INTERNAL_VOCABS), so its words are callable from every vocabulary (util:name, or USING: util) but
\ are never listed in the catalogue and have no category. Private (_) words cannot be called across
\ vocabularies, so anything more than one vocabulary needs belongs here: check util before writing a
\ helper, and move a helper here when a second vocabulary wants it (npm run dupes finds copies).
\ Choice types that two or more vocabularies share are defined here too: write choice<util:name> in a
\ header (or choice<name> after USING: util ;).
IN: util

\ ---- shared choice types ----

\ How block-cipher input is padded to whole blocks.
CHOICE: pkcs7-padding
  option pkcs7 "PKCS#7 padding (RFC 5652, section 6.3)." ;
  option none "No padding: the input must already be whole blocks." ;
;

\ The mode of operation of a block cipher.
CHOICE: block-mode
  option CBC "Cipher block chaining: each block is mixed with the one before it. Needs an IV." ;
  option CFB "Cipher feedback: a stream mode built on the cipher. Needs an IV." ;
  option OFB "Output feedback: a stream mode whose key stream does not depend on the data. Needs an IV." ;
  option CTR "Counter mode: a stream mode that encrypts a counter. Needs an IV." ;
  option ECB "Electronic codebook: no IV; equal blocks give equal output, which leaks patterns." ;
;

\ What separates the pieces of a text (lines, items, cells). The words of the choice are turned into text by
\ delimiter; use delimiter-or-none when "no separator at all" must be possible too.
CHOICE: delimiter
  option space "One space." ;
  option comma "A comma." ;
  option semicolon "A semicolon." ;
  option colon "A colon." ;
  option newline "A line feed (U+000A)." ;
  option crlf "A carriage return then a line feed." ;
  option cr "A lone carriage return." ;
  option tab "A tab." ;
;

\ The same as delimiter, with the empty string as a last option.
CHOICE: delimiter-or-none
  option space "One space." ;
  option comma "A comma." ;
  option semicolon "A semicolon." ;
  option colon "A colon." ;
  option newline "A line feed (U+000A)." ;
  option crlf "A carriage return then a line feed." ;
  option cr "A lone carriage return." ;
  option tab "A tab." ;
  option none "Nothing: the empty string." ;
;

\ What separates the numbers of an encoded list.
CHOICE: number-delimiter
  option space "One space." ;
  option comma "A comma." ;
  option newline "A line feed (U+000A)." ;
;

\ The case of letters.
CHOICE: letter-case
  option lower "Lower case." ;
  option upper "Upper case." ;
;

\ Where something is added to a piece of text or a block.
CHOICE: start-or-end
  option start "At the start (in front)." ;
  option end "At the end (behind)." ;
;

\ How the data of an op is written: as it is, or as hexadecimal text.
CHOICE: raw-or-hex
  option raw "The data as it is." ;
  option hex "Hexadecimal text; white space is ignored." ;
;

\ How the input of a fingerprint op is written (see wire-input).
CHOICE: wire-format
  option hex "Hexadecimal text; white space is ignored." ;
  option base64 "Base64 text (the standard alphabet)." ;
  option raw "The bytes as they are." ;
;

\ What a fingerprint op gives back.
CHOICE: fingerprint-output
  option hash "The MD5 hash of the fingerprint string." ;
  option string "The fingerprint string, not hashed." ;
  option full "Both, with the fields the string is made of." ;
;

\ The unit of a Unix timestamp.
CHOICE: time-unit
  option seconds "Seconds." ;
  option milliseconds "Milliseconds." ;
  option microseconds "Microseconds." ;
  option nanoseconds "Nanoseconds." ;
;

\ How a public or private key is written. What DER holds differs between the ops, so it has no help here.
CHOICE: key-format
  option PEM "PEM text: a base64 body between BEGIN and END lines." ;
  option DER ;
  option JWK "A JSON Web Key (RFC 7517), one line of JSON per key." ;
;

\ A hash function by name.
CHOICE: hash-algorithm
  option sha1 "SHA-1." ;
  option sha256 "SHA-256." ;
  option sha384 "SHA-384." ;
  option sha512 "SHA-512." ;
  option md5 "MD5." ;
;

\ The digest size of SHA-3 and Keccak, in bits.
CHOICE: sha3-size
  option 224 "224-bit digest." ;
  option 256 "256-bit digest." ;
  option 384 "384-bit digest." ;
  option 512 "512-bit digest." ;
;

\ ---- characters and text ----

: u16 ( b:bytes i:int big-endian:bool -- int )
  "The i-th 16-bit unit of the bytes (the bytes at 2 i and 2 i + 1), big-endian when big-endian is true, else little-endian. Raises the error of nth when the unit is not in the bytes." doc
  big-endian [ b 2 i * nth 256 * b 2 i * 1 + nth + ] [ b 2 i * nth b 2 i * 1 + nth 256 * + ] if ;

\ The table entry of byte b: its index in alpha, else ws or pad, else 255.
: _code-of ( b:int alpha:str ws:int pad:int -- int )
  alpha b cp>str split :> parts
  {
    [ parts len 2 = ] [ parts 0 nth len ]
    [ b 61 = ] [ pad ]
    [ b space? ] [ ws ]
    [ 255 ]
  } cond ;

: surrogate? ( cp:int -- bool )
  "True for a UTF-16 surrogate code point, U+D800 to U+DFFF (55296 to 57343): not a character on its own." doc
  cp 55296 57343 between? ;

: _code-chunks ( codes:list n:int -- list )
  0 codes len n + 1 - n div range [ n * dup n + codes len min codes -rot slice codes>str ] map ;

\ str-chunks slices the list of code points, not the string: slicing a string at a code point offset costs time in
\ proportion to the offset, which made a 64 KiB string cut at 7 take seconds.
: str-chunks ( s:str n:int -- list )
  "The pieces of s of n characters each, in order; the last one is shorter when n does not divide the length. The empty string gives no pieces. n must be at least 1." doc
  s str>codes n _code-chunks ;

: decode-table ( alpha:str ws:int pad:int -- bytes )
  "A 256-byte lookup table for translate: entry b is the index of byte b in alpha. A byte outside alpha gives ws for ASCII white space, pad for = and 255 otherwise; pass 255 for a marker you do not need." doc
  0 256 range [ alpha ws pad _code-of ] map list>bytes ;

: separator ( choice:str -- str )
  "The text for a delimiter choice: none gives the empty string, comma a comma, newline a line feed and anything else (space) a space." doc
  choice { "none" [ "" ] "comma" [ "," ] "newline" [ "\n" ] [ " " ] } case ;

: delimiter ( choice:str -- str )
  "The text for a delimiter choice of the wave 5 list and line ops: space (one space), comma, semicolon, colon, newline (a line feed, U+000A), crlf (carriage return then line feed), cr (a lone carriage return), tab and none (the empty string). Anything else is E_RANGE. Use the header form delimiter:choice<delimiter-or-none>=\"newline\" (or choice<delimiter> where none makes no sense). Unlike separator, an unknown choice is an error." doc
  choice {
    "space" [ " " ]
    "comma" [ "," ]
    "semicolon" [ ";" ]
    "colon" [ ":" ]
    "newline" [ "\n" ]
    "crlf" [ "\r\n" ]
    "cr" [ "\r" ]
    "tab" [ "\t" ]
    "none" [ "" ]
    [ "unknown delimiter choice (use space, comma, semicolon, colon, newline, crlf, cr, tab or none)" fail-range ]
  } case ;

: space-or-comma? ( b:int -- bool )
  "True for the separators of numeric text: ASCII white space (see space?) and the comma (44)." doc
  b 44 = b space? or ;

: check-symbols ( data:bytes table:bytes -- bytes )
  "Translate data through a decode table (see decode-table) and raise E_COERCE (a character is not in the alphabet) if any byte maps to 255. The translated bytes are returned with any other marker (white space, padding) left in place for the caller to handle. A constant number of interpreter steps for any length: the marker is looked for in the Latin-1 text of the bytes." doc
  data table translate :> out
  out bytes>latin1 255 cp>str split len 1 >
  [ "a character is not in the alphabet" fail-coerce ] when
  out ;

: zero-pad ( n:int w:int -- str )
  "The decimal digits of a non-negative integer, left-padded with zeros to at least w digits (never cut): 7 and 3 give 007, 1234 and 2 give 1234." doc
  "0" w n int>str len - 0 max repeat-str n int>str cat ;

: byte>hex ( b:int -- str )
  "Two upper-case hex digits of a byte 0 to 255, e.g. 0A or FF." doc
  b 256 + 16 int>str-radix 1 3 slice upper ;

: ordinal-suffix ( n:int -- str )
  "The English ordinal suffix of a non-negative integer: st, nd, rd or th (1 gives st, 2 nd, 3 rd, 11 to 13 th, 21 st, 111 th)." doc
  n 100 mod 11 13 between? [ "th" exit ] when
  n 10 mod { 1 [ "st" ] 2 [ "nd" ] 3 [ "rd" ] [ "th" ] } case ;

: tdiv ( a:int b:int -- int )
  "Integer division that rounds towards zero (div rounds down, so -7 2 div is -4 and -7 2 tdiv is -3). b must be positive." doc
  a 0 < [ a neg b div neg ] [ a b div ] if ;

: round-div ( n:int d:int -- int )
  "n divided by d, rounded to the nearest integer, halves up. n must not be negative and d must be positive." doc
  n 2 * d + d 2 * div ;

: total-text ( items:list total:bool -- str )
  "The items one per line; with total true, a line Total found: N (N is the number of items) and a blank line go in front. The output of the extractors and the date finder." doc
  items "\n" join
  total [ "Total found: " items len int>str cat "\n\n" cat swap cat ] when ;

: match-texts ( s:str pattern:str flags:str -- list )
  "The text of every match of a regular expression in s, in order, as a list of strings (regex:find-all keeps position and groups too; this keeps the text only). flags are the regex flags, empty for none." doc
  s pattern flags regex:find-all [ "text" get ] map ;

\ ---- numeric text ----

: number-tokens ( s:str -- list )
  "The tokens of numeric text: s split at runs of ASCII white space and commas (see space-or-comma?), empty pieces dropped." doc
  s str>codes [ dup space-or-comma? [ drop 32 ] when ] map codes>str " " split
  [ len 0 > ] filter ;

\ One unsigned byte value written in the radix; anything else is E_COERCE with msg.
: _byte-number ( t:str radix:int msg:str -- int )
  t 0 1 slice "-" = [ msg fail-coerce ] when
  t radix str>int-radix :> v
  v 255 > [ msg fail-coerce ] when
  v ;

: numbers>bytes ( data:bytes radix:int msg:str -- bytes )
  "Decode text of byte values written in the radix (2 to 36), separated by white space and/or commas (see number-tokens), to bytes. A value that is negative, not a number of the radix or over 255 is E_COERCE with the message msg." doc
  data bytes>latin1 number-tokens [ radix msg _byte-number ] map list>bytes ;

\ ---- hex escapes ----

\ p is the text after an escape introducer: the byte of its two leading hex digits (E_COERCE with
\ msg if either is not one), then the rest of p as Latin-1 bytes.
: _hex-escape ( p:str msg:str -- bytes )
  p len 2 < [ msg fail-coerce ] when
  p 0 1 slice "-" = [ msg fail-coerce ] when
  [ p 0 2 slice 16 str>int-radix ] [ drop -1 ] try :> v
  v 0 < [ msg fail-coerce ] when
  { v } list>bytes p 2 p len slice latin1>bytes cat ;

: _unescape-pieces ( pieces:list msg:str -- bytes )
  pieces 0 nth latin1>bytes
  pieces 1 pieces len slice [ msg _hex-escape ] map #[ ] bjoin cat ;

: hex-unescape ( s:str marker:str msg:str -- bytes )
  "Decode text in which each marker (for example % or =) introduces two hex digits (either case) that stand for one byte: the text is read as Latin-1 and the escapes are replaced by their bytes. A marker not followed by two hex digits is E_COERCE with the message msg." doc
  s marker split msg _unescape-pieces ;

\ ---- bytes and integers ----

: text-lossless ( b:bytes -- str )
  "The bytes as text without ever failing: UTF-8 when they are valid UTF-8, otherwise Latin-1 (one character per byte). For names in container formats (zip, tar), which are UTF-8 in newer files and the local code page in older ones." doc
  [ b bytes>str ] [ drop b bytes>latin1 ] try ;

: le-int ( data:bytes p:int n:int -- int )
  "The n bytes of data at p read as one little-endian unsigned integer (the first byte is the least significant; n of 0 gives 0). The caller has checked that the bytes are there: a read past the end is the slice error (use need-bytes first)." doc
  data p n le-bytes>int ;

: need-bytes ( data:bytes p:int n:int what:str -- )
  "Raises E_COERCE with the message what then is cut short unless data holds n bytes from offset p (a truncated file). what names the data, for example gzip data." doc
  p n + data len > [ what " is cut short" cat fail-coerce ] when ;

: names-of ( records:list -- list )
  "The name field of each record of a list, in order (the entries of an archive)." doc
  records [ "name" get ] map ;

\ E_RANGE for a name that is not there: it lists the first entries (the first eight) to help.
: _no-entry-named ( records:list name:str -- )
  records len 0 = [ "there are no entries, so there is no entry named " name cat fail-range ] when
  "no entry named " name cat ", the first entries are: " cat
  records names-of 0 records len 8 min slice ", " join cat fail-range ;

: pick-named ( records:list name:str -- record )
  "The first record of a list whose name field is exactly name. A name that is not there is E_RANGE, and the message lists the first eight names." doc
  records [ "name" get name = ] find :> i
  i 0 < [ records name _no-entry-named ] when
  records i nth ;

: byte-at ( d j:int -- int )
  "The element j of d (bytes, or a list of ints), or 0 past the end." doc
  j d len < [ d j nth ] [ 0 ] if ;

: bit-field ( d:bytes p:int n:int -- int )
  "The n bits (n up to 13) of d starting at bit position p (most significant bit first), zero padded past the end of d." doc
  d p 8 div byte-at 16 shl d p 8 div 1 + byte-at 8 shl bor d p 8 div 2 + byte-at bor
  24 p 8 mod - n - shr 1 n shl 1 - band ;

: nibbles>byte ( nibs i:int -- int )
  "Byte i made of two elements of nibs (a list or bytes of values 0 to 15): element 2i is the high nibble and 2i + 1 the low." doc
  nibs i 2 * nth 4 shl nibs i 2 * 1 + nth bor ;

: int>bytes ( n:int -- bytes )
  "The big-endian bytes of a non-negative integer, as few as possible: none at all for 0. Linear in the length (it goes through hex text)." doc
  n 0 =
  [ #[ ] ]
  [ n 16 int>str-radix dup len 2 mod 1 = [ "0" swap cat ] when hex>bytes ] if ;

: int>symbols ( n:int alpha:bytes -- bytes )
  "The digits of a non-negative integer written with the bytes of alpha as symbols, the radix being the length of alpha, most significant first; none for 0." doc
  [ n [ dup 0 > ] [ dup alpha len mod alpha swap nth emit alpha len div ] while drop ] collect-bytes rev ;

\ The big-endian integer of the digits (for a bytes with zero-prefix use).
: bytes>symbols ( data:bytes alpha:bytes -- bytes )
  "Big-integer radix conversion for Base58 and Base62 style text. The data is one big-endian integer written with the bytes of alpha as symbols (radix = the length of alpha), and each leading zero byte is one more copy of the first symbol. The integer limit of the language applies (E_LIMIT_VALUE)." doc
  0 data [ 0 = ] count-leading range [ drop alpha 0 nth ] map list>bytes
  data bytes>hex "0" swap cat 16 str>int-radix alpha int>symbols cat ;

\ z zero bytes, then the bytes of n.
: _zero-prefixed ( z:int n:int -- bytes )
  z zero-bytes n int>bytes cat ;

: symbols>bytes ( data:bytes table:bytes radix:int -- bytes )
  "The inverse of bytes>symbols. table is a decode table (see decode-table) built with 254 for white space and 255 for a byte outside the alphabet: an unknown symbol is E_COERCE and white space is ignored. Each leading zero digit becomes a zero byte. The integer limit applies (E_LIMIT_VALUE)." doc
  data table check-symbols [ 254 <> ] filter :> digits
  digits [ 0 = ] count-leading digits radix digits>int _zero-prefixed ;

\ ---- lists and byte searches ----

: list-flatten ( ll:list -- list )
  "The elements of a list of lists (or of bytes) joined in order into one list: one level of nesting removed. An empty ll gives the empty list." doc
  [ ll [ emit-all ] each ] collect ;

: contains-bytes? ( data:bytes needle:bytes -- bool )
  "True when data holds the bytes of needle side by side, in order; an empty needle is always found. The search is done on the Latin-1 text of both, so it takes a few interpreter steps for any length." doc
  needle len 0 =
  [ true ]
  [ data bytes>latin1 needle bytes>latin1 split len 1 > ]
  if ;

: drop-byte ( data:bytes b:int -- bytes )
  "The bytes of data without any byte equal to b (0 to 255). Done on the Latin-1 text, so it takes a few interpreter steps for any length." doc
  data bytes>latin1 b cp>str split "" join latin1>bytes ;

\ ---- letters and permutations ----

: letter? ( c:int -- bool )
  "True for an ASCII letter, A to Z or a to z." doc
  c 32 bor 97 - :> k
  k 0 >= k 25 <= and ;

: letters? ( t:str -- bool )
  "True when t is not empty and every character is an ASCII letter (either case)." doc
  t str>bytes [ letter? ] all? t len 0 > and ;

: digits? ( t:str -- bool )
  "True when t is not empty and every character is an ASCII decimal digit." doc
  t str>bytes [ dec-digit? ] all? t len 0 > and ;

: index-of ( p:bytes i:int -- int )
  "The position of the first element of p equal to i; E_RANGE when there is none. For a permutation this is the inverse permutation at i." doc
  p [ i = ] find dup 0 < [ drop { } 0 nth ] when ;

: perm-invert ( p:bytes -- bytes )
  "The inverse of a permutation of 0 to len-1 given as bytes: element p[i] = j becomes element j = i. E_RANGE if p is not a permutation." doc
  0 p len range [ p swap index-of ] map list>bytes ;

\ ---- keyed alphabets and squares ----

\ acc with c appended, when c is in alpha and not yet in acc.
: _keyed-alphabet-step ( acc:bytes alpha:bytes c:int -- bytes )
  alpha [ c = ] any?
  acc [ c = ] any? not
  and
  [ acc c 1 int>be-bytes cat ] [ acc ] if ;

: keyed-alphabet ( key:bytes alpha:bytes -- bytes )
  "The order of a keyed square: the distinct bytes of key that are in alpha, in key order, then the rest of alpha in its order. Repeats and bytes not in alpha are dropped from the key." doc
  key alpha cat #[ ] [ alpha swap _keyed-alphabet-step ] reduce ;

: square-positions ( grid:bytes -- bytes )
  "A 256-byte table for translate: entry b is the position of the byte b in grid (0 to len-1), and 255 for any byte not in grid. Build it from keyed-alphabet." doc
  grid bytes>str 255 255 decode-table ;

: upper-merge-i ( code:int -- int )
  "A letter code made upper case (bit 5 cleared) with J merged into I. Use it on letters only: other codes are only masked." doc
  code 223 band :> c
  c 74 = [ 73 ] [ c ] if ;

\ ---- checksums ----

: crc-presets ( -- str )
  "The CRC presets as text, one line per name and each line led by a line feed (so a search for line feed, name, space finds it): name, width in bits, poly, init, refin, refout, xorout (hex; T or F for the two reflect flags). Parameters from Greg Cook's catalogue of parametrised CRC algorithms. Shared by crc and generate-all." doc
  "\nCRC-3/GSM 3 3 0 F F 7\nCRC-3/ROHC 3 3 7 T T 0\nCRC-4/G-704 4 3 0 T T 0\nCRC-4/INTERLAKEN 4 3 F F F F\nCRC-4/ITU 4 3 0 T T 0\nCRC-5/EPC 5 09 09 F F 00\nCRC-5/EPC-C1G2 5 09 09 F F 00\nCRC-5/G-704 5 15 00 T T 00\nCRC-5/ITU 5 15 00 T T 00\nCRC-5/USB 5 05 1F T T 1F\nCRC-6/CDMA2000-A 6 27 3F F F 00\nCRC-6/CDMA2000-B 6 07 3F F F 00\nCRC-6/DARC 6 19 00 T T 00\nCRC-6/G-704 6 03 00 T T 00\nCRC-6/GSM 6 2F 00 F F 3F\nCRC-6/ITU 6 03 00 T T 00\nCRC-7/MMC 7 09 00 F F 00\nCRC-7/ROHC 7 4F 7F T T 00\nCRC-7/UMTS 7 45 00 F F 00\nCRC-8 8 07 00 F F 00\nCRC-8/8H2F 8 2F FF F F FF\nCRC-8/AES 8 1D FF T T 00\nCRC-8/AUTOSAR 8 2F FF F F FF\nCRC-8/BLUETOOTH 8 A7 00 T T 00\nCRC-8/CDMA2000 8 9B FF F F 00\nCRC-8/DARC 8 39 00 T T 00\nCRC-8/DVB-S2 8 D5 00 F F 00\nCRC-8/EBU 8 1D FF T T 00\nCRC-8/GSM-A 8 1D 00 F F 00\nCRC-8/GSM-B 8 49 00 F F FF\nCRC-8/HITAG 8 1D FF F F 00\nCRC-8/I-432-1 8 07 00 F F 55\nCRC-8/I-CODE 8 1D FD F F 00\nCRC-8/ITU 8 07 00 F F 55\nCRC-8/LTE 8 9B 00 F F 00\nCRC-8/MAXIM 8 31 00 T T 00\nCRC-8/MAXIM-DOW 8 31 00 T T 00\nCRC-8/MIFARE-MAD 8 1D C7 F F 00\nCRC-8/NRSC-5 8 31 FF F F 00\nCRC-8/OPENSAFETY 8 2F 00 F F 00\nCRC-8/ROHC 8 07 FF T T 00\nCRC-8/SAE-J1850 8 1D FF F F FF\nCRC-8/SAE-J1850-ZERO 8 1D 00 F F 00\nCRC-8/SMBUS 8 07 00 F F 00\nCRC-8/TECH-3250 8 1D FF T T 00\nCRC-8/WCDMA 8 9B 00 T T 00\nCRC-10/ATM 10 233 000 F F 000\nCRC-10/CDMA2000 10 3D9 3FF F F 000\nCRC-10/GSM 10 175 000 F F 3FF\nCRC-10/I-610 10 233 000 F F 000\nCRC-11/FLEXRAY 11 385 01A F F 000\nCRC-11/UMTS 11 307 000 F F 000\nCRC-12/3GPP 12 80F 000 F T 000\nCRC-12/CDMA2000 12 F13 FFF F F 000\nCRC-12/DECT 12 80F 000 F F 000\nCRC-12/GSM 12 D31 000 F F FFF\nCRC-12/UMTS 12 80F 000 F T 000\nCRC-13/BBC 13 1CF5 0000 F F 0000\nCRC-14/DARC 14 0805 0000 T T 0000\nCRC-14/GSM 14 202D 0000 F F 3FFF\nCRC-15/CAN 15 4599 0000 F F 0000\nCRC-15/MPT1327 15 6815 0000 F F 0001\nCRC-16 16 8005 0000 T T 0000\nCRC-16/A 16 1021 C6C6 T T 0000\nCRC-16/ACORN 16 1021 0000 F F 0000\nCRC-16/ARC 16 8005 0000 T T 0000\nCRC-16/AUG-CCITT 16 1021 1D0F F F 0000\nCRC-16/AUTOSAR 16 1021 FFFF F F 0000\nCRC-16/B 16 1021 FFFF T T FFFF\nCRC-16/BLUETOOTH 16 1021 0000 T T 0000\nCRC-16/BUYPASS 16 8005 0000 F F 0000\nCRC-16/CCITT 16 1021 0000 T T 0000\nCRC-16/CCITT-FALSE 16 1021 FFFF F F 0000\nCRC-16/CCITT-TRUE 16 1021 0000 T T 0000\nCRC-16/CCITT-ZERO 16 1021 0000 F F 0000\nCRC-16/CDMA2000 16 C867 FFFF F F 0000\nCRC-16/CMS 16 8005 FFFF F F 0000\nCRC-16/DARC 16 1021 FFFF F F FFFF\nCRC-16/DDS-110 16 8005 800D F F 0000\nCRC-16/DECT-R 16 0589 0000 F F 0001\nCRC-16/DECT-X 16 0589 0000 F F 0000\nCRC-16/DNP 16 3D65 0000 T T FFFF\nCRC-16/EN-13757 16 3D65 0000 F F FFFF\nCRC-16/EPC 16 1021 FFFF F F FFFF\nCRC-16/EPC-C1G2 16 1021 FFFF F F FFFF\nCRC-16/GENIBUS 16 1021 FFFF F F FFFF\nCRC-16/GSM 16 1021 0000 F F FFFF\nCRC-16/I-CODE 16 1021 FFFF F F FFFF\nCRC-16/IBM 16 8005 0000 T T 0000\nCRC-16/IBM-3740 16 1021 FFFF F F 0000\nCRC-16/IBM-SDLC 16 1021 FFFF T T FFFF\nCRC-16/IEC-61158-2 16 1DCF FFFF F F FFFF\nCRC-16/ISO-HDLC 16 1021 FFFF T T FFFF\nCRC-16/ISO-IEC-14443-3-A 16 1021 C6C6 T T 0000\nCRC-16/ISO-IEC-14443-3-B 16 1021 FFFF T T FFFF\nCRC-16/KERMIT 16 1021 0000 T T 0000\nCRC-16/LHA 16 8005 0000 T T 0000\nCRC-16/LJ1200 16 6F63 0000 F F 0000\nCRC-16/LTE 16 1021 0000 F F 0000\nCRC-16/M17 16 5935 FFFF F F 0000\nCRC-16/MAXIM 16 8005 0000 T T FFFF\nCRC-16/MAXIM-DOW 16 8005 0000 T T FFFF\nCRC-16/MCRF4XX 16 1021 FFFF T T 0000\nCRC-16/MODBUS 16 8005 FFFF T T 0000\nCRC-16/NRSC-5 16 080B FFFF T T 0000\nCRC-16/OPENSAFETY-A 16 5935 0000 F F 0000\nCRC-16/OPENSAFETY-B 16 755B 0000 F F 0000\nCRC-16/PROFIBUS 16 1DCF FFFF F F FFFF\nCRC-16/RIELLO 16 1021 B2AA T T 0000\nCRC-16/SPI-FUJITSU 16 1021 1D0F F F 0000\nCRC-16/T10-DIF 16 8BB7 0000 F F 0000\nCRC-16/TELEDISK 16 A097 0000 F F 0000\nCRC-16/TMS37157 16 1021 89EC T T 0000\nCRC-16/UMTS 16 8005 0000 F F 0000\nCRC-16/USB 16 8005 FFFF T T FFFF\nCRC-16/V-41-LSB 16 1021 0000 T T 0000\nCRC-16/V-41-MSB 16 1021 0000 F F 0000\nCRC-16/VERIFONE 16 8005 0000 F F 0000\nCRC-16/X-25 16 1021 FFFF T T FFFF\nCRC-16/XMODEM 16 1021 0000 F F 0000\nCRC-16/ZMODEM 16 1021 0000 F F 0000\nCRC-17/CAN-FD 17 1685B 00000 F F 00000\nCRC-21/CAN-FD 21 102899 000000 F F 000000\nCRC-24/BLE 24 00065B 555555 T T 000000\nCRC-24/FLEXRAY-A 24 5D6DCB FEDCBA F F 000000\nCRC-24/FLEXRAY-B 24 5D6DCB ABCDEF F F 000000\nCRC-24/INTERLAKEN 24 328B63 FFFFFF F F FFFFFF\nCRC-24/LTE-A 24 864CFB 000000 F F 000000\nCRC-24/LTE-B 24 800063 000000 F F 000000\nCRC-24/OPENPGP 24 864CFB B704CE F F 000000\nCRC-24/OS-9 24 800063 FFFFFF F F FFFFFF\nCRC-30/CDMA 30 2030B9C7 3FFFFFFF F F 3FFFFFFF\nCRC-31/PHILIPS 31 04C11DB7 7FFFFFFF F F 7FFFFFFF\nCRC-32 32 04C11DB7 FFFFFFFF T T FFFFFFFF\nCRC-32/AAL5 32 04C11DB7 FFFFFFFF F F FFFFFFFF\nCRC-32/ADCCP 32 04C11DB7 FFFFFFFF T T FFFFFFFF\nCRC-32/AIXM 32 814141AB 00000000 F F 00000000\nCRC-32/AUTOSAR 32 F4ACFB13 FFFFFFFF T T FFFFFFFF\nCRC-32/BASE91-C 32 1EDC6F41 FFFFFFFF T T FFFFFFFF\nCRC-32/BASE91-D 32 A833982B FFFFFFFF T T FFFFFFFF\nCRC-32/BZIP2 32 04C11DB7 FFFFFFFF F F FFFFFFFF\nCRC-32/C 32 1EDC6F41 FFFFFFFF T T FFFFFFFF\nCRC-32/CASTAGNOLI 32 1EDC6F41 FFFFFFFF T T FFFFFFFF\nCRC-32/CD-ROM-EDC 32 8001801B 00000000 T T 00000000\nCRC-32/CKSUM 32 04C11DB7 00000000 F F FFFFFFFF\nCRC-32/D 32 A833982B FFFFFFFF T T FFFFFFFF\nCRC-32/DECT-B 32 04C11DB7 FFFFFFFF F F FFFFFFFF\nCRC-32/INTERLAKEN 32 1EDC6F41 FFFFFFFF T T FFFFFFFF\nCRC-32/ISCSI 32 1EDC6F41 FFFFFFFF T T FFFFFFFF\nCRC-32/ISO-HDLC 32 04C11DB7 FFFFFFFF T T FFFFFFFF\nCRC-32/JAMCRC 32 04C11DB7 FFFFFFFF T T 00000000\nCRC-32/MEF 32 741B8CD7 FFFFFFFF T T 00000000\nCRC-32/MPEG-2 32 04C11DB7 FFFFFFFF F F 00000000\nCRC-32/NVME 32 1EDC6F41 FFFFFFFF T T FFFFFFFF\nCRC-32/PKZIP 32 04C11DB7 FFFFFFFF T T FFFFFFFF\nCRC-32/POSIX 32 04C11DB7 00000000 F F FFFFFFFF\nCRC-32/Q 32 814141AB 00000000 F F 00000000\nCRC-32/SATA 32 04C11DB7 52325032 F F 00000000\nCRC-32/V-42 32 04C11DB7 FFFFFFFF T T FFFFFFFF\nCRC-32/XFER 32 000000AF 00000000 F F 00000000\nCRC-32/XZ 32 04C11DB7 FFFFFFFF T T FFFFFFFF\nCRC-40/GSM 40 0004820009 0000000000 F F FFFFFFFFFF\nCRC-64/ECMA-182 64 42F0E1EBA9EA3693 0000000000000000 F F 0000000000000000\nCRC-64/GO-ECMA 64 42F0E1EBA9EA3693 FFFFFFFFFFFFFFFF T T FFFFFFFFFFFFFFFF\nCRC-64/GO-ISO 64 000000000000001B FFFFFFFFFFFFFFFF T T FFFFFFFFFFFFFFFF\nCRC-64/MS 64 259C84CBA6426349 FFFFFFFFFFFFFFFF T T 0000000000000000\nCRC-64/NVME 64 AD93D23594C93659 FFFFFFFFFFFFFFFF T T FFFFFFFFFFFFFFFF\nCRC-64/REDIS 64 AD93D23594C935A9 0000000000000000 T T 0000000000000000\nCRC-64/WE 64 42F0E1EBA9EA3693 FFFFFFFFFFFFFFFF F F FFFFFFFFFFFFFFFF\nCRC-64/XZ 64 42F0E1EBA9EA3693 FFFFFFFFFFFFFFFF T T FFFFFFFFFFFFFFFF\nCRC-82/DARC 82 0308C0111011401440411 000000000000000000000 T T 000000000000000000000" ;

\ ---- ciphers and tokens ----

: iv-or-zeros ( iv:bytes n:int -- bytes )
  "The IV, or n zero bytes when it is empty: the default of the ciphers that let the IV be left out (TEA, XTEA, RC6 and GOST 28147-89 treat an empty IV as zeros). n is the block size in bytes." doc
  iv len 0 = [ n zero-bytes ] [ iv ] if ;

: b64url-encode ( data:bytes padding:bool -- bytes )
  "data as URL-safe Base64 (RFC 4648 section 5, - and _) text, as bytes; padding on appends = to a multiple of four characters. The form JWT, Flask cookies and Fernet tokens use." doc
  data "url" padding base64:encode str>bytes ;

: b64url-decode ( text:bytes -- bytes )
  "The bytes of URL-safe Base64 text (given as bytes), with or without padding; text that is not URL-safe Base64 is E_COERCE." doc
  text "url" base64:decode ;

\ ---- calendar (days since 1970-01-01, proleptic Gregorian; Howard Hinnant's algorithms, public domain) ----

: _days-adj ( y:int m:int d:int -- int )
  y 400 div 146097 *
  y 400 mod dup 365 * over 4 div + swap 100 div -
  +
  m 9 + 12 mod 153 * 2 + 5 div d + 1 - +
  719468 - ;

: days-from-civil ( y:int m:int d:int -- int )
  "The number of days from 1970-01-01 to year y, month m (1 to 12) and day d (before 1970 negative). The day may run past the end of the month (31 February is early March), and the year may be zero or negative." doc
  y m 2 <= [ 1 ] [ 0 ] if - m d _days-adj ;

\ Step 4 of civil-from-days: mp counts months from March; the year ticks over in January and February.
: _civil4 ( mp:int doy:int y0:int -- int int int )
  y0 mp 2 + 12 div + mp 2 + 12 mod 1 + doy 153 mp * 2 + 5 div - 1 + ;

: _civil3 ( doy:int y0:int -- int int int )
  doy 5 * 2 + 153 div doy y0 _civil4 ;

: _civil2 ( yoe:int era:int doe:int -- int int int )
  doe 365 yoe * yoe 4 div + yoe 100 div - - yoe era 400 * + _civil3 ;

: _civil1 ( era:int doe:int -- int int int )
  doe doe 1460 div - doe 36524 div + doe 146096 div - 365 div era doe _civil2 ;

: civil-from-days ( days:int -- int int int )
  "The year, month (1 to 12) and day of the month of a day count from 1970-01-01, as three integers on the stack (year first). Floor division makes it right before 1970 too; the inverse of days-from-civil." doc
  days 719468 + dup 146097 div swap 146097 mod _civil1 ;

\ YYYY-MM-DDTHH:MM:SS.mmm from a year, month, day and the milliseconds into the day.
: _stamp-text ( y:int m:int d:int tod:int -- str )
  y 4 zero-pad "-" cat m 2 zero-pad cat "-" cat d 2 zero-pad cat "T" cat
  tod 3600000 div 2 zero-pad cat ":" cat tod 60000 div 60 mod 2 zero-pad cat ":" cat
  tod 1000 div 60 mod 2 zero-pad cat "." cat tod 1000 mod 3 zero-pad cat ;

: iso-from-ms ( ms:int -- str )
  "The UTC date and time of a Unix time in milliseconds as ISO 8601 text to the millisecond, without the zone letter: 1700000000123 gives 2023-11-14T22:13:20.123 (write Z after it). The year is at least four digits; times before the year 0 are not supported." doc
  ms 86400000 div civil-from-days ms 86400000 mod _stamp-text ;

\ ---- shared by the binary-format and report vocabularies (WP 5.57u) ----

: be-int ( data:bytes p:int n:int -- int )
  "The n bytes of data at p read as one big-endian unsigned integer (the first byte is the most significant; n of 0 gives 0). The caller has checked that the bytes are there: a read past the end is the slice error (use need-bytes first). The mirror of le-int." doc
  data p n be-bytes>int ;

: be-whole ( data:bytes -- int )
  "All the bytes of data read as one big-endian unsigned integer (empty bytes give 0). The whole-value form of be-int; the language integer limit applies to the length." doc
  data 0 data len be-bytes>int ;

: starts-with-bytes? ( data:bytes prefix:bytes -- bool )
  "True when data begins with the bytes of prefix; false (not an error) when data is shorter than prefix. Every bytes starts with the empty bytes. The bytes form of starts-with?." doc
  data len prefix len >= [ data 0 prefix len slice prefix = ] [ false ] if ;

: printable-bytes? ( data:bytes -- bool )
  "True when data is not empty and every byte is printable ASCII (32 to 126)." doc
  data len 0 > data [ dup 32 >= swap 126 <= and ] all? and ;

: name-in-table ( table:str key:str -- str )
  "The name that a table gives to a key. The table is text of entries between bars, each as key:name, for example |1:Blues|2:Classic Rock| (a leading and a trailing bar); the key is compared as text, so write a number in the form the table uses. The empty string when the key is not there." doc
  table "|" key cat ":" cat split :> parts
  parts len 2 < [ "" ] [ parts 1 nth "|" split 0 nth ] if ;

: pad-left ( s:str w:int -- str )
  "The text s with spaces added at the left up to a width of w characters; a text that is w characters or longer is returned as it is (never truncated)." doc
  " " w s len - 0 max repeat-str s cat ;

: pad-right ( s:str w:int -- str )
  "The text s with spaces added at the right up to a width of w characters; a text that is w characters or longer is returned as it is (never truncated)." doc
  s " " w s len - 0 max repeat-str cat ;

: bit-length ( n:int -- int )
  "The number of bits of a non-negative integer (0 for 0, 1 for 1, 8 for 255, 9 for 256)." doc
  n 0 = [ 0 ] [ n 2 int>str-radix len ] if ;

: int>b64url ( v:int -- str )
  "The big-endian bytes of a non-negative integer (none for 0) as Base64url text without padding, the form of the integer members of a JWK (RFC 7518 section 6.3)." doc
  v int>bytes false b64url-encode bytes>str ;

: wire-input ( data:bytes format:str -- bytes )
  "The bytes of an op's input given as hex text (format hex, white space ignored), Base64 text (format base64, the standard alphabet) or raw bytes (any other format name, normally raw). The shared input step of the fingerprint ops (JA3, JA4, HASSH)." doc
  format {
    "hex" [ data hex:decode ]
    "base64" [ data "standard" base64:decode ]
    [ data ]
  } case ;

: md5-hex ( s:str -- str )
  "The MD5 digest of the characters of s (as UTF-8) as 32 lower-case hex digits." doc
  s str>bytes md5:digest bytes>hex lower ;

\ ---- shared text, list and number words ----

: trim-space ( s:str -- str )
  "s without the white space (see space?) at its start and end." doc
  s [ space? ] trim-start [ space? ] trim-end ;

: shorten ( t:str -- str )
  "t for an error message: the first 40 characters and ... when t is longer than 40, else t as it is." doc
  t len 40 > [ t 0 40 slice "..." cat ] [ t ] if ;

: not-a-number ( t:str -- )
  "Raises E_COERCE for text that was to be a number: the message is not a number: and the text (see shorten)." doc
  "not a number: " t shorten cat fail-coerce ;

: lines ( text:str -- list )
  "The lines of the text that are not blank, each without the white space at its start and end." doc
  text "\n" split [ trim-space ] map [ len 0 > ] filter ;

: unsign ( s:str -- bool str )
  "The sign of a number in text: a leading + or - is taken off. Gives whether it was - (true) and the rest." doc
  s len 0 > [ s 0 1 slice ] [ "" ] if :> c
  {
    [ c "-" = ] [ true s 1 s len slice ]
    [ c "+" = ] [ false s 1 s len slice ]
    [ false s ]
  } cond ;

: words ( t:str -- list )
  "The non-empty pieces of t between spaces (only the space character; see tokens for the other separators)." doc
  t " " split [ len 0 > ] filter ;

: tokens ( text:str -- list )
  "The words of a text separated by white space (space, tab, carriage return and line feed) and commas." doc
  text "," split " " join "\t" split " " join "\r" split " " join "\n" split " " join words ;

: distinct ( items:list -- list )
  "The items with repeats dropped, each kept at its first position; items of any type. The time grows with the square of the number of different items: for strings only, list:unique is linear." doc
  items { } [ :> x :> acc acc x contains? [ acc ] [ acc x append ] if ] reduce ;

: cstring ( field:bytes -- bytes )
  "The bytes of a field up to its first NUL; the whole field when it has none." doc
  field bytes>latin1 "\x00" split 0 nth latin1>bytes ;

\ ---- integers ----

: isqrt ( n:int -- int )
  "The integer square root: the largest r with r * r <= n, by Newton's method from a power of two. n must not be negative." doc
  n 0 = [ 0 ] [
    1 n 2 int>str-radix len 1 + 2 div shl
    [ dup n over div + 2 div over < ] [ dup n swap div + 2 div ] while
  ] if ;

: lcm ( a:int b:int -- int )
  "The least common multiple of a and b. a and b must not both be 0 (that is E_DIV_ZERO)." doc
  a b gcd :> g
  a g div b * ;

\ ---- primes ----

: split-twos ( m:int s:int -- int int )
  "m written as d times 2 to the power k with d odd: gives d and s + k. m must not be 0." doc
  m 2 mod 0 = [ m 2 div s 1 + recurse ] [ m s ] if ;

: small-primes ( -- list )
  "The 46 primes below 200, in order." doc
  { 2 3 5 7 11 13 17 19 23 29 31 37 41 43 47 53 59 61 67 71 73 79 83 89 97 101 103 107 109 113 127 131
    137 139 149 151 157 163 167 173 179 181 191 193 197 199 } ;

\ True when n - 1 is reached by squaring x at most k times.
: _squarings ( x:int n:int k:int -- bool )
  x x * n mod :> y
  {
    [ k 0 <= ] [ false ]
    [ y n 1 - = ] [ true ]
    [ y n k 1 - recurse ]
  } cond ;

: miller-rabin-round ( n:int d:int s:int a:int -- bool )
  "One Miller-Rabin round with the base a for an odd n = d * 2^s + 1 (see split-twos): false means that n is certainly composite." doc
  a d n powmod
  dup 1 = over n 1 - = or
  [ drop true ] [ n s 1 - _squarings ] if ;

\ True when n passes a round with every one of the first 40 primes as its base.
: _passes-fixed-bases ( n:int d:int s:int -- bool )
  small-primes 0 40 slice [ :> a n d s a miller-rabin-round ] all? ;

: prime? ( n:int -- bool )
  "True when n is prime, the same answer every time: exact below 40,000 (trial division by the primes below 200), then the same trial division and Miller-Rabin rounds with the first 40 primes (2 to 173) as bases. It is proven exact below 3317044064679887385961981; above that a composite could pass." doc
  {
    [ n 2 < ] [ false ]
    [ n 200 < ] [ small-primes n contains? ]
    [ n small-primes 1 [ * ] reduce gcd 1 <> ] [ false ]
    [ n 40000 < ] [ true ]
    [ n n 1 - 0 split-twos _passes-fixed-bases ]
  } cond ;

\ ---- decimal numbers ----

\ The value of the digits of an exponent with its sign, E_RANGE past 1000. Leading zeros are dropped first, so that a
\ long run of digits is never turned into an integer.
: _exponent-value ( digits:str minus:bool -- int )
  digits str>codes [ 48 = ] count-leading :> z
  "0" digits z digits len slice cat :> d
  d len 5 > [ 1001 ] [ d str>int ] if :> e
  e 1000 > [ "the exponent of a number must be between -1000 and 1000" fail-range ] when
  minus [ e neg ] [ e ] if ;

\ The text after the e as { exponent }, or { } when it is not a signed integer.
: _exponent ( t:str -- list )
  t unsign :> digits :> minus
  digits digits? [ { digits minus _exponent-value } ] [ { } ] if ;

\ n * 10^e as { numerator denominator } in lowest terms, for a negative e.
: _over-ten ( n:int e:int -- list )
  10 e neg pow :> d
  n d gcd :> g
  { n g div d g div } ;

: _decimal-parts ( parts:list -- list )
  parts 0 nth unsign "." split :> pieces :> minus
  pieces len 2 > [ { } exit ] when
  pieces 0 nth pieces len 2 = [ pieces 1 nth ] [ "" ] if :> fp
  fp cat :> ds
  ds digits? not [ { } exit ] when
  parts len 1 = [ { 0 } ] [ parts 1 nth _exponent ] if :> found
  found len 0 = [ { } exit ] when
  ds str>int minus [ neg ] when :> n
  found 0 nth fp len - :> e
  e 0 < [ n e _over-ten ] [ { n 10 e pow * 1 } ] if ;

: decimal-ratio ( s:str -- list )
  "The exact value of a decimal number in text as { numerator denominator } in lowest terms, the denominator at least 1: an optional sign (+ or -), digits with at most one point and at least one digit (.5 and 5. are fine), and an optional exponent e or E with an optional sign. The empty list when s is not such a number (no white space, no underscore, no second sign). An exponent outside -1000 to 1000 is E_RANGE." doc
  s lower "e" split :> parts
  parts len 2 > [ { } ] [ parts _decimal-parts ] if ;
