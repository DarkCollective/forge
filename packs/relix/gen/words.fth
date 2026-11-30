\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ The hand-written sources and terminals of the relix vocabulary (RELIX.md 3.2, 3.6 and 4.8; TOOLKIT T54).
\ gen/generate.mjs copies this file into vocab/relix.fth after the generated header and IN: relix. It names no vocabulary.
\
\ Every source starts with the data input `any`, which it ignores (RELIX.md 3.2). Every terminal takes a relation.
\ The bodies hand their values to two private primitives that R3 supplies in packs/relix/prims/relix.ts:
\
\   _source   ( .. name:str -- ext{relation} )   a source: the values above, then the word's name, builds the leaf
\   _terminal ( .. name:str -- .. )              a terminal: the values above, then the word's name, runs the call
\
\ Until R3 lands, those two primitives are not defined, so the file parses and its headers and META clauses are
\ checked (packages/packs/test/relix-gen.test.ts), but the words do not run. The sources and terminals are not
\ operator rows, so they are not in operators.json. `input:tab` is the core word in vocabulary `input`, not part of
\ this file (RELIX.md 3.2.1).

: input ( any tab:str format:choice{csv|tsv|json|ndjson}=csv header:bool=true -- ext{relation} )
  "Read a named input tab and parse it with the core parser that the format names. The result is a relation named after the tab. Use it for a plain CSV, TSV, JSON or NDJSON tab. A tab that needs byte steps first, such as Base64 or compression, starts with input:tab instead. The data input above it is ignored." doc
  "Relix: sources" category
  any tab format header "input" _source ;

META: input
  use-when "Your data is a tab of the bake as CSV, TSV, JSON or NDJSON and needs no byte steps first." ;
  param tab "The name of the input tab, exactly as it is named in the bake." ;
  param format "The format of the tab: csv, tsv, json or ndjson." ;
  param header "Read the first row as the column names. Used for CSV and TSV only." ;
  see-also from inline ;
;

: from ( t:ext{table} name:str="" -- ext{relation} )
  "Lift a table to a relation, so that the relation words can work on it. The name is the Relix name of the table; an empty name means a generated one. Two different tables with the same name in one relation are an error." doc
  "Relix: sources" category
  t name "from" _source ;

META: from
  use-when "You have a table from another words pack or from a parser and want to start a relation from it." ;
  param name "The Relix name of the table. Empty means a generated name." ;
  see-also input inline ;
;

: inline ( any table:ext{relix-expr} -- ext{relation} )
  "Build a relation from an inline table written in Relix syntax, such as a Markdown or CSV table. Used for small fixtures and for an example that must run on its own. The text is limited in length." doc
  "Relix: sources" category
  any table "inline" _source ;

META: inline
  use-when "The rows are few and written in the recipe itself, such as a fixture for a test or a small reference table." ;
  param table "The rows of an inline table, in Relix syntax, such as a Markdown or CSV table." ;
  see-also input from ;
;

: generate ( any generator:choice{Range|Naturals|Primes} lo:int hi:int step:int=1 -- ext{relation} )
  "Build a relation from a built-in generator. Range gives the integers from lo to hi by step. Naturals and Primes never end, so a blocking operator needs a bound above them." doc
  "Relix: sources" category
  any generator lo hi step "generate" _source ;

META: generate
  use-when "You need numbers or primes instead of a stored table, such as the integers of a range." ;
  param generator "Range, Naturals or Primes." ;
  param lo "The first value of a Range." ;
  param hi "The last value of a Range." ;
  param step "The distance between values of a Range." ;
  see-also input recur ;
;

: unit ( any -- ext{relation} )
  "The relation with one row and no columns, which joins with anything and keeps its rows. In Relix it is written UNIT, or DEE." doc
  "Relix: sources" category
  any "unit" _source ;

META: unit
  use-when "You need a single empty row to start a query from, for example to join nothing onto a fixed value." ;
  see-also empty ;
;

: empty ( any -- ext{relation} )
  "The relation with no rows and no columns. In Relix it is written EMPTY, or DUM." doc
  "Relix: sources" category
  any "empty" _source ;

META: empty
  use-when "You need a relation that is known to have no rows, such as the start of a union with nothing in it." ;
  see-also unit ;
;

: recur ( any name:str -- ext{relation} )
  "The accumulator of the enclosing FIX or ITERATE. It is valid only in the step of one of those. Its name must match the name of the enclosing FIX or ITERATE." doc
  "Relix: sources" category
  any name "recur" _source ;

META: recur
  use-when "You are writing the step of a recursion and need the rows the step has so far." ;
  param name "The name of the enclosing FIX or ITERATE." ;
  see-also fix iterate ;
;

: run ( r:ext{relation} limit:int[0..]=0 -- ext{table} )
  "Execute the query. The engine parses, analyses, optimises, plans and runs it. A limit of 0 means the row limit of the pack; a larger limit is cut to that row limit." doc
  "Relix: results" category
  r limit "run" _terminal ;

META: run
  use-when "You want the rows of the query as a table." ;
  param limit "The most rows to return. 0 means the pack's row limit." ;
  see-also explain schema ;
;

: explain ( r:ext{relation} format:choice{text|json}=text as-written:bool=false -- str )
  "The physical plan of the query, with row estimates. It plans the rewritten tree, which is what runs, unless as-written is set. It reads no data." doc
  "Relix: results" category
  r format as-written "explain" _terminal ;

META: explain
  use-when "You want to see how the engine will run the query before running it." ;
  param format "text for a readable plan, or json for a structured one." ;
  param as-written "Plan the tree as written, not the rewritten one." ;
  see-also run optimized ;
;

: optimized ( r:ext{relation} rewrites:bool=false -- str )
  "The rewritten logical tree of the query, as Relix text. With rewrites set, a second section lists the rules that changed it." doc
  "Relix: results" category
  r rewrites "optimized" _terminal ;

META: optimized
  use-when "You want to see what the engine changes in the query before it runs." ;
  param rewrites "Also list the rewrite rules that fired." ;
  see-also explain run ;
;

: schema ( r:ext{relation} -- ext{table} )
  "One row per output column of the query, with its name, type and position. It needs analysis only, not data." doc
  "Relix: results" category
  r "schema" _terminal ;

META: schema
  use-when "You want the column names and types a query would return, without running it." ;
  see-also run ;
;

: >text ( r:ext{relation} spelling:choice{keywords|glyphs}=keywords -- str )
  "The Relix text that would run, normalised through the engine's printer. Keywords are the default spelling; glyphs write the operators as symbols." doc
  "Relix: results" category
  r spelling ">text" _terminal ;

META: >text
  use-when "You want the Relix text of a relation, for a script, a page or a message." ;
  param spelling "keywords for SELECT and JOIN, or glyphs for the symbols." ;
  see-also parse ;
;

: parse ( text:str -- ext{relation} )
  "Parse a Relix expression into a relation. Free names become tables that are bound to input tabs when the query runs. A script of statements is not accepted." doc
  "Relix: sources" category
  text "parse" _terminal ;

META: parse
  use-when "You have Relix text for one expression and want it as a relation to work on." ;
  param text "A Relix expression, not a script." ;
  see-also >text input ;
;
