\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ rat: the words of the exact rational kind `rat` (MATH.md sections 5.1 and 6.1). A fraction is built by `make` or by
\ `ratio`, read back by `num` and `den`, and demoted by `norm`. The kind and the four private words are TypeScript
\ (src/kinds/rat/, src/prims/rat.ts); the public words and `ratio`, which is only integer arithmetic on the parts, are FL.
\
\   rat:make  ( n:int d:int -- any )   the fraction n/d in lowest terms, an int when d divides n
\   rat:ratio ( a:any b:any -- any )   the exact quotient of two exact numbers (int or rat), demoted
\   rat:num   ( x:any -- int )         the numerator of an int or a rat
\   rat:den   ( x:any -- int )         the denominator of an int or a rat
\   rat:norm  ( x:any -- any )         a rat with a denominator of 1 as an int; anything else as it is
\   rat:number? ( x:any -- bool )      whether x is an exact number (int or rat)
IN: rat

: make ( n:int d:int -- any )
  "The exact fraction n over d in lowest terms. The sign is kept on the numerator. A denominator of 0 is E_DIV_ZERO. The result is demoted: an int when the denominator comes to 1 (6 and 3 give the int 2), otherwise a fraction (1 and 3 give 1/3)." doc
  "Fractions" category
  n d rat:_make ;

: ratio ( a:any b:any -- any )
  "The exact quotient of two exact numbers, each an int or a fraction: 6 and 3 give the int 2, 1 and 3 give 1/3, and 1/2 and 1/4 give 2. It is the exact counterpart of the float division /. A num operand is E_TYPE (a float has no exact quotient); a zero divisor is E_DIV_ZERO. The result is demoted." doc
  "Fractions" category
  a rat:_num b rat:_den * :> n
  a rat:_den b rat:_num * :> d
  n d rat:_make ;

: num ( x:any -- int )
  "The numerator of an int or a fraction in lowest terms: 3 for 3/4, -7 for -7/2, and the int itself for an int." doc
  "Fractions" category
  x rat:_num ;

: den ( x:any -- int )
  "The denominator of an int or a fraction in lowest terms: 4 for 3/4, 2 for -7/2, and 1 for an int." doc
  "Fractions" category
  x rat:_den ;

: norm ( x:any -- any )
  "Demote a fraction explicitly: a fraction whose denominator is 1 (a literal such as rat\"4/2\" keeps its kind) becomes an int, so that = works against an int. Any other value, including a fraction with a denominator above 1, is returned unchanged." doc
  "Fractions" category
  x rat:_norm ;

: number? ( x:any -- bool )
  "Whether the value is an exact number: true for an int or a fraction, false for anything else (a num, a complex number, a text)." doc
  "Fractions" category
  [ x rat:_num drop true ] [ drop false ] try ;
