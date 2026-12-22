\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ qty: the words of the quantity kind `qty` (M3.2): make, convert, base, value, unit, dimension, norm, const and the -with
\ forms that read an explicit unit library (MATH.md sections 6.2 and 7.3). Internal: a pipeline reaches it through
\ `quantity:*`. The kind, its methods and the exact conversion are TypeScript (src/kinds/qty/, src/prims/qty.ts); the
\ public words are FL over the private ones, and the words without a library read the base library, `unitlib:base`.
\ A quantity is written 2[m], 1/3[m/s^2], -9.81[m/s^2] or (3+4i)[ohm]; arithmetic on quantities is the generic + - * /
\ pow neg abs sqrt min max and the comparisons (MATH.md section 6.2), which need no word of this vocabulary.
\
\   qty:make         ( v:any u:str -- any )                         the number v in the unit u
\   qty:make-with    ( v:any u:str lib:ext{unitlib} -- any )        the same, the unit read in the library lib
\   qty:convert      ( q:any u:str -- any )                         q in the unit u (an offset unit allowed)
\   qty:convert-with ( q:any u:str lib:ext{unitlib} -- any )        the same, the unit read in the library lib
\   qty:base         ( q:any -- any )                               q in the coherent SI unit of its dimension
\   qty:value        ( q:any -- any )                               the number of a quantity
\   qty:unit         ( q:any -- str )                               the canonical text of its unit
\   qty:dimension    ( q:any -- str )                               its dimension, as unitlib:dimension writes it
\   qty:norm         ( q:any -- any )                               a quantity with no unit as its number
\   qty:const        ( name:str lib:ext{unitlib} -- any )           a constant of a library as a quantity
IN: qty

: make-with ( v:any u:str lib:ext{unitlib} -- any )
  "The quantity of the number v in the unit written u, read in the unit library lib. v is an int, a num, a fraction or a complex number; a unit symbol the library does not define is E_RANGE. A unit with no dimension and no angle unit comes out as a plain number (1 and m/km give 1/1000), as every result of quantity arithmetic does. An offset unit (degC, degF) cannot have a complex value (E_TYPE)." doc
  "Quantities" category
  v u lib qty:_make ;

: make ( v:any u:str -- any )
  "The quantity of the number v in the unit written u, read in the base unit library: 2 and \"m\" give 2[m], 9.81 and \"m/s^2\" give 9.81[m/s^2]. See qty:make-with." doc
  "Quantities" category
  v u unitlib:base qty:make-with ;

: convert-with ( q:any u:str lib:ext{unitlib} -- any )
  "The quantity q in the unit written u, read in the unit library lib. The dimensions must agree, else E_UNITS with the two in the detail. The conversion is exact (the factors are fractions); a conversion between an angle unit with pi in its factor (degree) and one without (radian) gives a num. An offset unit is handled exactly (100 degC is 212 degF). A plain number is a quantity with no unit." doc
  "Quantities" category
  q u lib qty:_convert ;

: convert ( q:any u:str -- any )
  "The quantity q in the unit written u, read in the base unit library: 1[mi] converted to km gives 1.609344[km]. The dimensions must agree, else E_UNITS. See qty:convert-with." doc
  "Quantities" category
  q u unitlib:base qty:convert-with ;

: base ( q:any -- any )
  "The quantity q in the coherent SI unit of its dimension, written with m, kg, s, A, K, mol and cd: 1 km/h gives 5/18[m/s] and 100 degC gives 373.15[K]. A quantity whose dimension is 1, an angle in degrees included, is a plain number (90 deg gives the num pi/2)." doc
  "Quantities" category
  q qty:_base ;

: value ( q:any -- any )
  "The number of a quantity, in its own unit: 2 for 2[m], the complex number for (3+4i)[ohm]. A plain number is its own value." doc
  "Quantities" category
  q qty:_value ;

: unit ( q:any -- str )
  "The canonical text of the unit of a quantity: kg*m/s^2, 1/s, or 1 for a plain number." doc
  "Quantities" category
  q qty:_unit ;

: dimension ( q:any -- str )
  "The dimension of a quantity as exponents of the seven SI base dimensions, in the order L M T I Th N J: L M T^-2 for a force, 1 for a plain number or an angle." doc
  "Quantities" category
  q qty:_dimension ;

: norm ( q:any -- any )
  "Demote a quantity explicitly: the literal qty\"2[1]\" keeps its kind, and norm gives the int 2; a quantity with a unit, and any other value, is returned unchanged." doc
  "Quantities" category
  q qty:_norm ;

: const ( name:str lib:ext{unitlib} -- any )
  "The constant name of the unit library lib as a quantity, with the unit it is defined in: c0 gives 299792458[m/s]. The library must define the units of the constant, so merge unitlib:constants with unitlib:base first. The year and the uncertainty of a measured constant are not part of the quantity and take no part in arithmetic. An unknown constant is E_RANGE." doc
  "Quantities" category
  name lib qty:_const ;
