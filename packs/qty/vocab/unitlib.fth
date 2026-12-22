\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ unitlib: the words of the unit library kind `unitlib` (MATH.md section 7.3). A library is a value: a topic pack returns
\ one, and the user merges it with the base library and passes it to a conversion word (M3.2). The kind, merge and the
\ resolution of a unit expression are TypeScript (src/kinds/unitlib/, src/prims/unitlib.ts); the public words are FL.
\ A unit expression is written as in a library, `m/s^2`, `J/(kg*K)`, `1/s`, with the symbols of the library it is
\ resolved in; a symbol it does not define is E_RANGE with the symbol in the detail.
\
\   unitlib:parse     ( s:str -- ext{unitlib} )                    the library written in s
\   unitlib:merge     ( a:ext{unitlib} b:ext{unitlib} -- ext{unitlib} )  a then b; a symbol defined differently is E_RANGE
\   unitlib:base      ( -- ext{unitlib} )                          the base library: SI, its prefixes, common non-SI units
\   unitlib:constants ( -- ext{unitlib} )                       the physical constants (merge it with the base library)
\   unitlib:hash      ( lib:ext{unitlib} -- str )                  the content hash (SHA-256 of the canonical text)
\   unitlib:unit      ( lib:ext{unitlib} expr:str -- str )         the canonical text of a unit expression
\   unitlib:dimension ( lib:ext{unitlib} expr:str -- str )         its dimension: the SI base dimensions L M T I Th N J
\   unitlib:factor    ( lib:ext{unitlib} expr:str -- any )         its exact factor to the coherent SI unit
\   unitlib:pi-power  ( lib:ext{unitlib} expr:str -- int )         the power of pi in that factor (angle units: 1)
\   unitlib:offset    ( lib:ext{unitlib} expr:str -- any )         the offset of degC and degF, else 0
IN: unitlib

\ A typed slot coerces the text to the kind at the call, so this is the parser.
: _in ( x:ext{unitlib} -- ext{unitlib} ) x ;

: parse ( s:str -- ext{unitlib} )
  "Read a unit library from its text: sections [unit], [prefix] and [const], and an entry on each line, such as furlong = 201.168[m] or kn = 1852/3600[m/s]. Text that is not a library is E_COERCE with the offset of the first wrong character; a text over 64 KiB is E_LIMIT_VALUE." doc
  "Unit libraries" category
  s _in ;

: merge ( a:ext{unitlib} b:ext{unitlib} -- ext{unitlib} )
  "The library a with the entries of b added. A symbol only one defines is kept; a symbol both define must mean the same in both (the same dimension and factor), and then b's entry is kept. A symbol defined differently is E_RANGE with the reason conflict and the symbol and both definitions in the detail." doc
  "Unit libraries" category
  a b unitlib:_merge ;

: base ( -- ext{unitlib} )
  "The base unit library: the SI base units, the coherent derived units with special names, the SI prefixes (ronna to quecto included) and the common units that are exact, such as the international foot, pound, mile and nautical mile." doc
  "Unit libraries" category
  unitlib:_base ;

: constants ( -- ext{unitlib} )
  "The library of physical constants: the seven defining constants of the SI and the others exact by definition (c0, h_P, e_c, k_B, N_A, K_cd, dnu_Cs, g_n, R_gas, F_C, sigma_SB) and the measured CODATA 2022 constants with their year and uncertainty. It defines the electronvolt (eV) and otherwise names units of the base library, so merge it with unitlib:base before reading a constant with qty:const." doc
  "Unit libraries" category
  unitlib:_constants ;

: hash ( lib:ext{unitlib} -- str )
  "The content hash of a library: SHA-256 (lowercase hex) of its canonical text, so two libraries with the same entries have the same hash whatever the order, spaces or number spellings of the text they were read from." doc
  "Unit libraries" category
  lib unitlib:_hash ;

: unit ( lib:ext{unitlib} expr:str -- str )
  "A unit expression in its canonical text, checked against the library: kg*m/s^2 for m*kg/s^2 and 1/s for s^-1. A symbol the library does not define is E_RANGE; text that is not a unit expression is E_COERCE with the offset of the first wrong character." doc
  "Unit libraries" category
  lib expr unitlib:_unit ;

: dimension ( lib:ext{unitlib} expr:str -- str )
  "The dimension of a unit expression as exponents of the seven SI base dimensions, in the order L M T I Th N J (length, mass, time, current, temperature, amount, luminous intensity): N is L M T^-2, and a number with no dimension is 1. The radian and the steradian have no dimension." doc
  "Unit libraries" category
  lib expr unitlib:_dimension ;

: pi-power ( lib:ext{unitlib} expr:str -- int )
  "The power of pi in the factor of a unit expression: 1 for degree, gradian and turn, which are rational multiples of pi radians, -1 for the parsec in astronomical units, and 0 for every other unit and for a ratio of two angle units." doc
  "Unit libraries" category
  lib expr unitlib:_pi ;

: factor ( lib:ext{unitlib} expr:str -- any )
  "The exact factor of a unit expression to the coherent SI unit of its dimension, an int or a fraction: 0.3048 for ft, 1/1000 for g, 1 for N. An expression whose factor has a power of pi (degree) is E_RANGE: read unitlib:pi-power and the factor of the angle unit without it. An offset unit has the factor of its scale (degF: 5/9)." doc
  "Unit libraries" category
  {
    [ lib expr unitlib:_pi 0 = ] [ lib expr unitlib:_factor-n lib expr unitlib:_factor-d rat:make ]
    [ "the factor has a power of pi" fail-range ]
  } cond ;

: offset ( lib:ext{unitlib} expr:str -- any )
  "The offset of an offset unit in coherent units (273.15 for degC), so that coherent = value * factor + offset; 0 for every other unit." doc
  "Unit libraries" category
  lib expr unitlib:_offset-n lib expr unitlib:_offset-d rat:make ;
