\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ math: the pack verbs and mode words shared by the three kinds (M2.5): `math:>num`, `math:exact?`, `math:re`, `math:im`, `math:conj`, `math:arg`, `math:mode`, `math:angle` and `math:complex?` (MATH.md section 6.1). Internal.
\ The verbs are implemented by the kinds (src/kinds/<kind>/verbs.ts); the private word math:_verb (src/prims/math.ts) takes a
\ plain int or num itself and offers any other number to its kind, so each public word is one line of FL.
\
\   math:>num    ( x:any -- any )    every exact number inside becomes a num, correctly rounded
\   math:exact?  ( x:any -- bool )   whether every number inside is exact
\   math:re      ( x:any -- any )    the real part
\   math:im      ( x:any -- any )    the imaginary part
\   math:conj    ( x:any -- any )    the complex conjugate
\   math:arg     ( x:any -- any )    the principal argument, in the unit of math.angle
\   math:mode    ( -- str )          the option math.mode: exact or approx
\   math:angle   ( -- str )          the option math.angle: rad or deg
\   math:complex? ( -- bool )        the option math.complex
\
\ Shared helpers for the packs, in FL:
\
\   math:show         ( x:any -- str )    the text of a result (an ext value prints itself)
\   math:atanh-series ( v:num -- num )    atanh(v) by its series, for |v| below 1/2
\   math:expm1        ( y:num -- num )    e^y - 1, accurate also near 0
IN: math

: >num ( x:any -- any )
  "Approximate: every exact number inside becomes a num, correctly rounded (the nearest double; a value beyond the largest double is E_RANGE). An int becomes a num, a num is returned unchanged, a fraction becomes a num, a complex number has both parts converted (an imaginary part that comes to +0 gives a plain num), and a matrix is converted cell by cell. It is how to leave exact mode for one value." doc
  "Math" category
  x ">num" math:_verb ;

: exact? ( x:any -- bool )
  "Whether the number is exact: true for an int, a fraction and a complex number of exact parts; false for a num and a complex number of num parts. A matrix is exact only if every cell is." doc
  "Math" category
  x "exact?" math:_verb ;

: re ( x:any -- any )
  "The real part: the number itself for an int, a num or a fraction, and the real part of a complex number as its own kind (an int, a fraction or a num). A matrix gives the matrix of the real parts of its cells." doc
  "Math" category
  x "re" math:_verb ;

: im ( x:any -- any )
  "The imaginary part: 0 for an int or a fraction (the int 0), 0.0 for a num, and the imaginary part of a complex number as its own kind. A matrix gives the matrix of the imaginary parts of its cells." doc
  "Math" category
  x "im" math:_verb ;

: conj ( x:any -- any )
  "The complex conjugate: the number itself for an int, a num or a fraction, and re - im i for a complex number (a num imaginary part of -0 becomes +0, so the number moves from the lower side of a branch cut to the upper side and demotes to its real part). A matrix is conjugated cell by cell; this is not the conjugate transpose." doc
  "Math" category
  x "conj" math:_verb ;

: arg ( x:any -- any )
  "The principal argument in the unit of the option math.angle: radians in (-pi, pi] (the default) or degrees in (-180, 180]. In radians it agrees with the imaginary part of ln on both sides of the cut. It is the int 0 for an exact number that is zero or positive and the num 0.0 for a positive num. In radians a negative number gives pi (a num), where an exact one (a negative fraction, a complex number of exact parts that is not on the positive real axis) has no exact result: in exact mode it is E_RANGE naming math:>num, in approx mode the num; a negative int and a plain num give the num at once. In degrees an exact number on an axis or a diagonal has an exact result (a negative number is the int 180, 1+i is the int 45), in either mode; any other exact one follows math.mode as above, the num being in degrees. A num -0.0 lies on the negative real axis and gives pi (180 in degrees), as ln reads it. A matrix is mapped cell by cell." doc
  "Math" category
  x "arg" math:_verb ;

: mode ( -- str )
  "The option math.mode of the run: exact (the default) or approx. In exact mode a function of an exact number with no exact result is E_RANGE; in approx mode it gives a num. A pipeline sets it; FL cannot." doc
  "Math" category
  math:_mode ;

: angle ( -- str )
  "The option math.angle of the run: rad (the default) or deg, the unit of the real angles a math function reads (sin, cos, tan, cplx:polar) and returns (asin, acos, atan, atan2, math:arg on a fraction, a complex number or a matrix). A complex result is always in radians." doc
  "Math" category
  math:_angle ;

: complex? ( -- bool )
  "The option math.complex of the run: true (the default) if a function of a real number may give a complex result, as sqrt of a negative fraction does." doc
  "Math" category
  math:_complex ;

: show ( x:any -- str )
  "The text of a result: an ext value prints itself (the text form of its kind), a plain int or num is written by value:to-text." doc
  "Math" category
  x type "ext" = [ x ext>text ] [ x value:to-text ] if ;

\ ---- logarithms and powers near 1 ----

\ { term sum k done } of the series of atanh(v) and of e^y - 1.
: _atanh-step ( st:list v2:num -- list )
  st 0 nth v2 * :> t
  st 2 nth 2 + :> k
  st 1 nth t k int>num / + :> s
  { t s k st 1 nth s = } ;

: _expm1-step ( st:list y:num -- list )
  st 2 nth 1 + :> k
  st 0 nth y * k int>num / :> t
  st 1 nth t + :> s
  { t s k st 1 nth s = } ;

: atanh-series ( v:num -- num )
  "atanh(v) by its series, for |v| below 1/2 (outside it the series converges slowly or not at all). ln((1 + v) / (1 - v)) is twice this, which keeps the accuracy that ln loses near 1." doc
  "Math" category
  v v * :> v2
  { v v 1 false } [ dup 3 nth not ] [ v2 _atanh-step ] while 1 nth ;

: expm1 ( y:num -- num )
  "e to the power y, less 1, accurate also when y is near 0 (by the series below 1/2 in size, else exp y less 1)." doc
  "Math" category
  y abs 0.5 < [ { y y 1 false } [ dup 3 nth not ] [ y _expm1-step ] while 1 nth ] [ y exp 1.0 - ] if ;
