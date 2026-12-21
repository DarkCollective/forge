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
\   math:arg     ( x:any -- any )    the principal argument, in radians
\   math:mode    ( -- str )          the option math.mode: exact or approx
\   math:angle   ( -- str )          the option math.angle: rad or deg
\   math:complex? ( -- bool )        the option math.complex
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
  "The principal argument in radians, in (-pi, pi], whatever the option math.angle: it agrees with the imaginary part of ln on both sides of the cut. It is the int 0 for an exact number that is zero or positive, the num 0.0 for a positive num, and pi (a num) for a negative number, where an exact one (a negative fraction, a complex number of exact parts that is not on the positive real axis) has no exact result: in exact mode it is E_RANGE naming math:>num, in approx mode the num. A negative int and a plain num give the num at once. A num -0.0 lies on the negative real axis and gives pi, as ln reads it. A matrix is mapped cell by cell." doc
  "Math" category
  x "arg" math:_verb ;

: mode ( -- str )
  "The option math.mode of the run: exact (the default) or approx. In exact mode a function of an exact number with no exact result is E_RANGE; in approx mode it gives a num. A pipeline sets it; FL cannot." doc
  "Math" category
  math:_mode ;

: angle ( -- str )
  "The option math.angle of the run: rad (the default) or deg, the unit in which a plain angle is read by the math functions that read one. The inverse functions and math:arg always give radians." doc
  "Math" category
  math:_angle ;

: complex? ( -- bool )
  "The option math.complex of the run: true (the default) if a function of a real number may give a complex result, as sqrt of a negative fraction does." doc
  "Math" category
  math:_complex ;
