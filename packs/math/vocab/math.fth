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
\   math:angle   ( -- str )          the option math.angle: rad, deg or grad
\   math:complex? ( -- bool )        the option math.complex
\
\ Shared helpers for the packs, in FL:
\
\   math:show         ( x:any -- str )    the text of a result (an ext value prints itself)
\   math:atanh-series ( v:num -- num )    atanh(v) by its series, for |v| below 1/2
\   math:half-turn    ( -- int )          half a turn in that unit: 180, 200, or 0 in radians
\   math:largest      ( -- num )          the largest decimal there is
\   math:smallest     ( -- num )          the smallest decimal above 0
\   math:log1p        ( u:num -- num )    ln(1 + u), accurate also near 0
\   math:expm1        ( y:num -- num )    e^y - 1, accurate also near 0
\
\ Everyday functions of one real number (an int, a num or a fraction) for the console and the packs; the ops are in calc:
\
\   math:trunc        ( x:any -- int )             the whole part
\   math:frac         ( x:any -- any )             the part after the point
\   math:sign         ( x:any -- int )             -1, 0 or 1
\   math:exponent     ( x:any -- int )             the power of ten of its first digit
\   math:remainder    ( x:any y:any -- any )       what is left of x after whole times y
\   math:round-to     ( x:any places:int -- any )  rounded to that many decimal places
\   math:root         ( x:any k:int -- any )       the real k-th root
\   math:seeded       ( seed:str count:int -- list )  repeatable random whole numbers below 2^53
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
  "The principal argument in the unit of the option math.angle: radians in (-pi, pi] (the default) or degrees in (-180, 180] or gradians in (-200, 200]. In radians it agrees with the imaginary part of ln on both sides of the cut. It is the int 0 for an exact number that is zero or positive and the num 0.0 for a positive num. In radians a negative number gives pi (a num), where an exact one (a negative fraction, a complex number of exact parts that is not on the positive real axis) has no exact result: in exact mode it is E_RANGE naming math:>num, in approx mode the num; a negative int and a plain num give the num at once. In degrees and gradians an exact number on an axis or a diagonal has an exact result (a negative number is the int 180 in degrees, 1+i is the int 45), in either mode; any other exact one follows math.mode as above, the num being in degrees. A num -0.0 lies on the negative real axis and gives pi (180 in degrees, 200 in gradians), as ln reads it. A matrix is mapped cell by cell." doc
  "Math" category
  x "arg" math:_verb ;

: mode ( -- str )
  "The option math.mode of the run: exact (the default) or approx. In exact mode a function of an exact number with no exact result is E_RANGE; in approx mode it gives a num. A pipeline sets it; FL cannot." doc
  "Math" category
  math:_mode ;

: angle ( -- str )
  "The option math.angle of the run: rad (the default), deg or grad, the unit of the real angles a math function reads (sin, cos, tan, cplx:polar) and returns (asin, acos, atan, atan2, math:arg on a fraction, a complex number or a matrix). A complex result is always in radians." doc
  "Math" category
  math:_angle ;

: half-turn ( -- int )
  "Half a turn in the unit of the option math.angle where it counts one: 180 for degrees, 200 for gradians, and 0 for radians, where it is pi." doc
  "Math" category
  math:angle { "deg" [ 180 ] "grad" [ 200 ] [ 0 ] } case ;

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

: log1p ( u:num -- num )
  "The natural logarithm of 1 + u, accurate also when u is near 0, where ln of 1 + u loses digits: 1e-10 gives 9.9999999995e-11. u is above -1." doc
  "Math" category
  u -1.0 <= [ "the logarithm of 1 + u needs u above -1" fail-range ] when
  u abs 0.4 < [ u u 2.0 + / math:atanh-series 2.0 * ] [ 1.0 u + ln ] if ;

\ ---- the ends of the decimals ----

: largest ( -- num )
  "The largest decimal there is, about 1.8 times 10 to the 308." doc
  "Math" category
  1.7976931348623157e308 ;

: smallest ( -- num )
  "The smallest decimal above 0, about 5 times 10 to the -324. Decimals below 2.2e-308 have fewer digits than others." doc
  "Math" category
  5e-324 ;

\ ---- everyday functions of a real number ----

\ A num is read as the decimal it is written as (0.3 is 3/10), so 0.3 0.1 math:remainder is 0 as on paper.
: _decimal-value ( x:num -- any )
  x value:to-text util:decimal-ratio :> r
  r 0 nth r 1 nth rat:make rat:norm ;

: exact ( x:any -- any )
  "The exact value of a real number: an int or a fraction itself, and a num as the decimal it is written as, so 0.1 gives 1/10. A complex number or a matrix is E_TYPE." doc
  "Math" category
  {
    [ x type "num" = ] [ x _decimal-value ]
    [ x rat:number? ] [ x ]
    [ "a real number is needed" fail-coerce 0 ]
  } cond ;

\ The result r in the kind of the argument: a num where x is one.
: _like ( r:any x:any -- any ) x type "num" = [ r math:>num ] [ r ] if ;

: trunc ( x:any -- int )
  "The whole part of a real number, the digits before the point: 3.7 gives 3 and -3.7 gives -3." doc
  "Math" category
  x exact :> r
  r rat:num r rat:den tdiv ;

: frac ( x:any -- any )
  "The fractional part of a real number, with its sign: 3.7 gives 0.7 and -7/2 gives -1/2. It and math:trunc add up to the number." doc
  "Math" category
  x exact x trunc - x _like ;

: sign ( x:any -- int )
  "The sign of a real number: -1, 0 or 1." doc
  "Math" category
  x exact rat:num :> n
  { [ n 0 < ] [ -1 ] [ n 0 > ] [ 1 ] [ 0 ] } cond ;

: exponent ( x:any -- int )
  "The power of ten of the first digit of a real number: 1234 gives 3, 0.05 gives -2, and 0 gives 0." doc
  "Math" category
  x exact abs :> r
  r 0 = [ 0 exit ] when
  \ the numbers of digits give it or one more
  r rat:num int>str len r rat:den int>str len - :> e
  r e 0 < [ 1 10 e neg pow rat:make ] [ 10 e pow ] if < [ e 1 - ] [ e ] if ;

: remainder ( x:any y:any -- any )
  "What is left of x after taking away y a whole number of times, with the sign of y: 7.5 and 2 give 1.5. Decimals and fractions are taken exactly. y must not be 0 (E_DIV_ZERO)." doc
  "Math" category
  x exact :> a
  y exact :> b
  a a b rat:ratio floor b * - x _like y _like ;

: round-to ( x:any places:int -- any )
  "A real number rounded to a number of decimal places, a half away from zero: 2.675 to 2 places is 2.68. Negative places round to tens, hundreds and so on. A num is rounded as the decimal it is written as." doc
  "Math" category
  places -1000 1000 "places" check-int-range
  10 places abs pow :> unit
  x exact :> r
  places 0 < [ r unit rat:ratio round unit * ] [ r unit * round unit rat:ratio ] if x _like ;

\ The whole k-th root of n (0 or more), rounded down, by Newton's method from a power of two above it.
: _whole-root ( n:int k:int -- int )
  n 2 < [ n exit ] when
  1 n 2 int>str-radix len k ceil-div shl
  [ :> r r k 1 - * n r k 1 - pow div + k div r < r swap ] [ :> r r k 1 - * n r k 1 - pow div + k div ] while ;

\ The exact root of a fraction of 0 or more as { root }, or { } where it is not a fraction.
: _exact-root ( r:any k:int -- list )
  r rat:num k _whole-root :> p
  r rat:den k _whole-root :> q
  p k pow r rat:num = q k pow r rat:den = and [ { p q rat:ratio } ] [ { } ] if ;

: root ( x:any k:int -- any )
  "The real k-th root of a real number, k from 1 to 1000: -8 and 3 give -2. It is exact where it can be (27/8 gives 3/2). Another root of an exact number is E_RANGE in exact mode and a num in approx mode; a num gives a num. An even root of a negative number is not real: E_RANGE." doc
  "Math" category
  k 1 1000 "the order of a root" check-int-range
  x exact :> r
  r 0 < k 2 mod 0 = and [ "an even root of a negative number is not real" fail-range ] when
  r 0 < [ -1 ] [ 1 ] if :> s
  r abs k _exact-root :> found
  found len 1 = [ found 0 nth s * x _like exit ] when
  x type "num" = math:mode "approx" = or not [
    "this root has no exact result: set the option \"Exact or approximate\" (math.mode) to approx for a decimal" fail-range
  ] when
  r abs math:>num :> a
  a 1 k int>num / fpow :> g
  \ one step of Newton's method takes the last digits
  g g a g k 1 - int>num fpow / - k int>num / - s int>num * ;

\ ---- repeatable random numbers ----

\ The eight bytes at 8 i as a whole number below 2^53: their first 53 bits.
: _bits53 ( block:bytes i:int -- int )
  block i 8 * 8 be-bytes>int 2048 div ;

: seeded ( seed:str count:int -- list )
  "Random whole numbers from 0 to 2^53 - 1 that depend only on the seed: the SHA-256 digests of the text \"seed:0\", \"seed:1\" and so on, eight bytes for each number, of which the first 53 bits count. A longer list starts with the shorter one. They can be repeated by anyone who knows the seed, so they are not for keys or passwords." doc
  "Math" category
  0 count 3 + 4 div range [ :> j
    seed ":" cat j int>str cat str>bytes "256" sha2:digest :> block
    0 4 range [ :> i block i math:_bits53 ] map
  ] map { } [ cat ] reduce 0 count slice ;
