\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ recipe: the words that compiled recipes call. Internal: never listed in the catalogue.
\ Container steps work on bytes; every word here that takes data takes bytes, so a str is
\ UTF-8 encoded at the boundary.
IN: recipe

\ How the bytes of the data are read as text.
CHOICE: text-encoding
  option utf8 "UTF-8 text." ;
  option latin1 "Latin-1 text: each byte is one character." ;
;

: as-bytes ( bytes -- bytes )
  "Normalise the data to bytes. A str becomes its UTF-8 bytes; other types are a type error." doc
  ;

: as-data ( v:any -- any )
  "The data as a compiled recipe hands it to a step that takes text or bytes. An int, a num, a bool, a record or a list (and JSON null, which is a record underneath) becomes the text that value:to-text gives (the FL display form of a number, compact JSON for a record or a list); every other value (str, bytes, quot, file, ext values) is left exactly as it is, so binary data is never read as text." doc
  v type :> t
  t "int" = t "num" = or t "bool" = or t "record" = or t "list" = or
  [ v json:compact ] [ v ] if ;

: as-param ( v:any -- any )
  "A register's value as a compiled recipe hands it to an ext parameter: bytes become str (strict UTF-8, E_COERCE otherwise), an int, a num, a bool, a record or a list becomes the text that value:to-text gives, and every other value (str, ext values) is left exactly as it is. For parameters only, never for the data." doc
  v type "bytes" = [ v bytes>str ] [ v as-data ] if ;

: latin1 ( str -- bytes )
  "Literal helper: a string whose code points are byte values 0 to 255." doc
  latin1>bytes ;

: base64 ( str -- bytes )
  "Literal helper: a string in standard base64." doc
  str>bytes "standard" base64:decode ;

: matches ( bytes pattern:regex flags:str encoding:choice<text-encoding>="utf8" -- bool )
  "True when the pattern matches somewhere in the data, which is read as utf8 or latin1." doc
  encoding "latin1" = [ bytes>latin1 ] [ bytes>str ] if
  pattern flags regex:test ;

: section ( bytes pattern:regex flags:str encoding:choice<text-encoding>="utf8" body:quot -- bytes )
  "Run body on every non-empty match; the bytes between matches are untouched." doc
  pattern flags encoding _split-matches
  [ 2 mod 1 = [ body call as-bytes ] when ] mapi
  #[ ] bjoin ;

: branch ( bytes test:quot then:quot else:quot -- any )
  "Run test on a copy of the data; then run then or else on the data." doc
  dup test call [ then call ] [ else call ] if ;

: repeat ( bytes n:int[1..1000] body:quot -- bytes )
  "Run body n times, feeding each result to the next." doc
  n [ body call as-bytes ] times ;

: settle ( bytes cap:int[1..1000] body:quot -- bytes )
  "Run body until its result equals its input, at most cap times." doc
  dup body call as-bytes
  dup2 = cap 1 = or
  [ nip ] [ nip cap 1 - body recurse ] if ;

\ ---- registers ----

\ The compiled form of a register step (RECIPES-1.1 section 2.7): run the body on a copy of the
\ data, then bind what it leaves with `:>`. The data is left as it was. Internal, never a catalogue word.
: peek ( any body:quot -- any any )
  "Run body on a copy of the data; leave the data and push what body leaves." doc
  dup body call ;
