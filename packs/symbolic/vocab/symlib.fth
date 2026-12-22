\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ symlib: the words of the rule library kind `symlib` (M4.3) and the rewrite words that read it (MATH.md sections 6.3 and
\ 7.2). Internal. A library is a value of named sections, each an ordered list of rules `lhs -> rhs [if cond]` or, in the
\ section fn, definitions `fn name(?a, ?b) = body`; `?x` is a pattern variable. The kind, the matcher and the rewrite
\ engine are TypeScript (src/kinds/symlib/, src/kernel/rules.ts, src/prims/symlib.ts); the public words are FL over them.
\ The match words are named here, in this vocabulary, because a vocabulary is one file; `sym:match` and `sym:rewrite*`
\ are one-line wrappers of them in vocab/sym.fth.
\
\   symlib:parse        ( s:str -- ext{symlib} )                               the library written in s
\   symlib:merge        ( a:ext{symlib} b:ext{symlib} -- ext{symlib} )         a then b; b's entries come first in a section
\   symlib:base         ( -- ext{symlib} )                                     the base library (fn, simplify and expand sections)
\   symlib:hash         ( lib:ext{symlib} -- str )                             the content hash (SHA-256 of the canonical text)
\   symlib:sections     ( lib:ext{symlib} -- list )                            the section names
\   symlib:rules        ( lib:ext{symlib} section:str -- list )                the entries of a section, as records
\   symlib:match        ( e:any pattern:any -- list )                          every binding of a pattern against e
\   symlib:rewrite-down ( e:any lib:ext{symlib} section:str -- any )           one top-down pass of the rules of a section
\   symlib:rewrite-up   ( e:any lib:ext{symlib} section:str -- any )           one bottom-up pass
\   symlib:rewrite      ( e:any lib:ext{symlib} section:str -- any )           passes to a fixed point, a cycle is E_RANGE
IN: symlib

\ A typed slot coerces the text to the kind at the call, so this is the parser.
: _in ( x:ext{symlib} -- ext{symlib} ) x ;

: parse ( s:str -- ext{symlib} )
  "Read a rule library from its text: section headers such as [simplify], rules lhs -> rhs or lhs -> rhs if condition, and in the section [fn] definitions fn name(?a, ?b) = body, one per line, with # comments. A name that starts with ? is a pattern variable; every one of the right side and the condition must occur in the left side. Text that is not a library is E_COERCE with the offset and line of the first wrong character; a text over 64 KiB, a line over 1024 code units, more than 64 sections or 4096 entries is E_LIMIT_VALUE." doc
  "Rule libraries" category
  s _in ;

: merge ( a:ext{symlib} b:ext{symlib} -- ext{symlib} )
  "The merge of two libraries, section by section. In a section the entries of b come first, then those of a, so the later library overrides (the first rule that applies wins); an entry both hold is kept once. A function name both define must be defined identically, else E_RANGE with the reason conflict and both definitions in the detail. More than 64 sections or 4096 entries is E_LIMIT_VALUE. merge is associative and merge of a with itself is a." doc
  "Rule libraries" category
  a b symlib:_merge ;

: base ( -- ext{symlib} )
  "The base rule library of the kernel: the function table (section fn: sec, csc, cot, sech, csch, coth, asinh, acosh, atanh, log10), the simplification rules (section simplify) and the expansion rules (section expand) (MATH.md section 7.2). sym:eval uses the function table without being given it." doc
  "Rule libraries" category
  symlib:_base ;

: hash ( lib:ext{symlib} -- str )
  "The content hash of a library: SHA-256 (lowercase hex) of its canonical text (sections sorted by name, entries in order), so two libraries with the same entries in the same order have the same hash whatever the spaces, comments or spellings of the texts they were read from." doc
  "Rule libraries" category
  lib symlib:_hash ;

: sections ( lib:ext{symlib} -- list )
  "The names of the sections of a library that have entries, sorted by code point." doc
  "Rule libraries" category
  lib symlib:_sections ;

: rules ( lib:ext{symlib} section:str -- list )
  "The entries of a section, in order, as a list of records. A rule is {kind: rule, lhs, rhs, cond, text} with lhs and rhs expressions that hold pattern variables and cond the text of the condition (an empty string when there is none); a function is {kind: fn, name, params, body, text}. A section the library does not have gives an empty list." doc
  "Rule libraries" category
  lib section symlib:_rules ;

: match ( e:any pattern:any -- list )
  "Every way the pattern matches the expression e as a whole, as a list of records from pattern variable (with its ?) to the expression it stands for, in a fixed order that is the same on every host. The pattern is a text with ?x variables or an expression. A sum or a product matches in any order of its terms or factors, and a bare variable among them takes a share of the rest (x+?y against x+a+b gives ?y = a+b). A pattern sum or product with no bare variable may match some of the terms of e, and then the record has a key rest holding the others. More than 256 matches is E_LIMIT_VALUE." doc
  "Rule libraries" category
  e pattern symlib:_match ;

: rewrite-down ( e:any lib:ext{symlib} section:str -- any )
  "One top-down pass of the rules of a section over e: each node, outermost first, takes the first rule that matches it (and whose condition holds), once, and the result is not looked into again in the same pass. A section the library lacks is E_RANGE." doc
  "Rule libraries" category
  e lib section symlib:_down ;

: rewrite-up ( e:any lib:ext{symlib} section:str -- any )
  "One bottom-up pass of the rules of a section over e: the children first, then the node rebuilt from them takes the first rule that matches it, once. A section the library lacks is E_RANGE." doc
  "Rule libraries" category
  e lib section symlib:_up ;

: rewrite ( e:any lib:ext{symlib} section:str -- any )
  "Top-down passes of the rules of a section until a pass leaves the expression unchanged. At most 1000 passes (E_LIMIT_STEPS); a form that comes round again within the last 64 is a cycle, E_RANGE with detail.cycle listing the expressions of the cycle. A section the library lacks is E_RANGE." doc
  "Rule libraries" category
  e lib section symlib:_fix ;
