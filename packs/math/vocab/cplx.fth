\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ cplx: the words of the complex number kind `cplx` (MATH.md sections 5.1 and 6.1). A complex number is built by `make`
\ or `polar` and demoted by `norm`; `norm` is also how a literal such as cplx"3+0i" is made comparable with an int.
\ The kind and the three private words are TypeScript (src/kinds/cplx/, src/prims/cplx.ts); the public words are FL.
\ The real and imaginary parts, the conjugate and the argument are the verbs math:re, math:im, math:conj and math:arg
\ (M2.5), so there are no cplx:re or cplx:im words.
\
\   cplx:make  ( re:any im:any -- any )   the number re + im i from two real parts, demoted
\   cplx:polar ( r:any theta:any -- any ) the number of modulus r and argument theta (per math.angle)
\   cplx:norm  ( x:any -- any )           a cplx whose imaginary part is zero as its real part; anything else as it is
IN: cplx

: make ( re:any im:any -- any )
  "The complex number re + im i from two real parts, each an int, a num or a fraction. An imaginary part of exact 0 gives the real part back (3 and 0 give the int 3). A num part makes both parts num, and a num imaginary part of -0 is kept, because it puts the number on the lower side of a branch cut of ln, sqrt and the inverse functions. A complex part is E_TYPE." doc
  "Complex numbers" category
  re im cplx:_make ;

: polar ( r:any theta:any -- any )
  "The complex number of modulus r and argument theta. A plain theta is read in the unit of the option math.angle (radians or degrees). The result is approximate (num parts) except where it is exact: an argument of 0, or in degrees a multiple of 90, with an exact modulus. In exact mode any other exact pair is E_RANGE, as sin of a fraction is; use a num operand or set the option \"Exact or approximate\" (math.mode) to approx." doc
  "Complex numbers" category
  r theta cplx:_polar ;

: norm ( x:any -- any )
  "Demote a complex number explicitly: a cplx whose imaginary part is an exact 0 or a num +0 (a literal such as cplx\"3+0i\" keeps its kind) becomes its real part, so that = works against an int. Any other value, including a num -0 imaginary part, is returned unchanged." doc
  "Complex numbers" category
  x cplx:_norm ;
