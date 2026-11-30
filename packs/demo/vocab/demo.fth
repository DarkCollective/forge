\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ demo: the vocabulary of the demo pack, a small pack that proves the pack mechanism (PACKS.md section 2.6). It has one
\ ext kind, `demo-tally` (how many times each byte value occurs), with a viewer and a parameter helper on the page. The
\ kind and the two private words are TypeScript (src/kinds/demo-tally/, src/prims/demo.ts); the ops, their documentation
\ and their metadata are FL.
\
\   demo:tally ( data -- ext{demo-tally} )                  count the byte values of the data
\   demo:merge ( data extra:ext{demo-tally}="" -- ext{demo-tally} ) count them and add the tally in extra
IN: demo

: tally ( data:bytes -- ext{demo-tally} )
  "Count how many times each byte value occurs in the data. The result is a byte tally: its text form lists each byte that occurs as two hex digits, an equals sign and the count, in ascending byte order, for example 41=3,42=1. The empty input gives the empty tally." doc
  "Demo" category
  data demo:_count ;

META: tally
  use-when "You want to see which byte values a piece of data holds and how often, or a first value of the byte tally kind to try the demo pack with." ;
  see-also merge ;
;

: merge ( data:bytes extra:ext{demo-tally}="" -- ext{demo-tally} )
  "Count how many times each byte value occurs in the data and add the byte tally in extra. The extra tally is given in its text form, a list of BB=N entries separated by commas (BB the byte as two hex digits, N the count), for example 41=3,42=1; the empty text adds nothing. Text that is not a byte tally is E_COERCE with the offset of the first wrong character." doc
  "Demo" category
  data demo:_count extra demo:_add ;

META: merge
  use-when "You have counted some data already and want the counts of more data added to them." ;
  param extra "A byte tally to add: BB=N entries separated by commas, bytes in ascending order, for example 41=3,42=1." ;
  see-also tally ;
;
