\ Copyright 2026 Darkcollective, LLC. Licensed under the Apache License, Version 2.0.
\ quantity: the public text ops of the pack (M3.3): numbers with units for pipelines (MATH.md section 6.2). The only
\ vocabulary of the pack that is in the catalogue. Every op takes the text form of a quantity of the kind `qty` and gives
\ the canonical text of the result. A quantity is written in brackets with no space, 2[m], 1/3[m/s^2], 9.81[m/s^2] or
\ (3+4i)[ohm]; 2 m is not a quantity (E_COERCE) and a plain number needs the unit 1, 5[1]. Everything is FL over the
\ words of the internal vocabularies (qty, unitlib, math); the only conversion is the coercion of a `str` to the kind at a
\ typed slot, so a text the kind refuses is E_COERCE with the kind's message and offset. Units are read in the base unit
\ library. The options of the run (math.mode, math.angle) are read by no op here: a quantity names its unit (MD19), so the
\ same pipeline means the same in every session. A dimension that does not agree is E_UNITS, arithmetic on degC or degF
\ is E_TYPE, and a unit the base library does not define is E_COERCE.
\
\   quantity:convert   ( q:str to:str as:choice -- str )     the quantity in the unit `to` (an offset unit allowed)
\   quantity:base      ( q:str as:choice -- str )            the quantity in the coherent SI unit of its dimension
\   quantity:arith     ( a:str b:ext{qty} op:choice as:choice -- str )  a op b for two quantities (add, sub, mul, div)
\   quantity:temperature-difference ( t:str from:str as:choice -- str )  how much warmer t is, in K or degR
\   quantity:temperature-change     ( t:str by:str as:choice -- str )    t made warmer by a difference
\   quantity:dimension ( q:str -- str )                      its dimension, L M T^-2 for a force
\   quantity:unit      ( q:str -- str )                      the canonical text of its unit
\   quantity:value     ( q:str -- str )                      the number of the quantity, in its own unit
\   quantity:constant  ( name:str -- str )                   a physical constant as a quantity (two lines when measured)
IN: quantity

\ ---- private: text in, text out ----

\ Pipeline text often ends with a line break, so the text is trimmed of white space before the kind reads it.
\ A typed slot coerces the text to the kind at the call, so this is the parser.
: _qty-in ( x:ext{qty} -- ext{qty} ) x ;
: _q ( t:str -- ext{qty} ) t util:trim-space _qty-in ;

\ The result as text: exact (the kind's own text, fractions as n/d) or decimal (the value as the nearest double).
: _show ( x:any as:str -- str )
  as "decimal" = [ x math:>num math:show ] [ x math:show ] if ;

\ The base library with the constants, the one a constant is read in.
MEMO: _lib ( -- ext{unitlib} )
  unitlib:base unitlib:constants unitlib:merge ;

\ The value of the attribute key in an attribute text such as year=2022, u=1.5e-15, or the empty text when it is absent.
: _attr ( attrs:str key:str -- str )
  key "=" cat :> head
  attrs ", " split [ head starts-with? ] filter :> hits
  hits len 0 = [ "" ] [ hits 0 nth :> hit hit head len hit len slice ] if ;

\ The attributes of the constant name in the text of a library: the part of its line inside the braces, or "".
: _attrs ( name:str -- str )
  _lib ext>text "\n" split [ name " = " cat starts-with? ] filter 0 nth :> line
  line "{" index-of :> at
  at 0 < [ "" ] [ line at 1 + line len 1 - slice ] if ;

\ ---- conversion ----

: convert ( q:str to:str as:choice{exact|decimal}=exact -- str )
  "Write a quantity in another unit. The dimensions must agree, else E_UNITS with both in the detail. The conversion is exact: 5280[ft] to mi gives 1[mi], and 100[degC] to degF gives 212[degF] (an offset unit is allowed here and nowhere else). A value that is not whole prints as a fraction, 1[mi] to km gives 25146/15625[km]; as decimal it is the nearest double, 1.609344[km]. A conversion between an angle unit with pi in its factor (degree) and one without (radian) is always a decimal. Units are read in the base library; an unknown one is E_COERCE." doc
  "Units" category
  q _q to util:trim-space qty:convert as _show ;

META: convert
  use-when "You have a quantity such as 5280[ft] or 100[degC] and want it in another unit of the same kind, exactly." ;
  param to "The unit to write the quantity in, such as mi or m/s." ;
  param as "exact prints fractions as n/d; decimal prints the value as a decimal number." ;
  expects "A quantity in brackets, such as 5280[ft]" ;
  see-also base ;
;

: base ( q:str as:choice{exact|decimal}=exact -- str )
  "Write a quantity in the coherent SI unit of its dimension, with m, kg, s, A, K, mol and cd: 1[km/h] gives 5/18[m/s] and 100[degC] gives 7463/20[K] (373.15[K] as decimal). A quantity of dimension 1 is a plain number, so 90[deg] gives the decimal 1.5707963267948966." doc
  "Units" category
  q _q qty:base as _show ;

META: base
  use-when "You have a quantity in any unit, such as 1[km/h] or 100[degC], and want it in the coherent SI unit to compare or calculate." ;
  param as "exact prints fractions as n/d; decimal prints the value as a decimal number." ;
  expects "A quantity in brackets, such as 1[km/h]" ;
  see-also dimension ;
;

: arith ( a:str b:ext{qty} op:choice{add|sub|mul|div}=add as:choice{exact|decimal}=exact -- str )
  "Calculate a op b for two quantities: add, sub, mul or div. The sum and the difference need equal dimensions (else E_UNITS) and are in the unit of a: 1[km] and 500[m] give 3/2[km]. The product and the quotient combine the units: 6[m] div 2[s] gives 3[m/s], and a quotient with no dimension is a plain number (2[m] div 3[km] gives 1/1500). Division by zero is E_DIV_ZERO, and degC and degF are E_TYPE here. Values may be complex, (3+4i)[ohm]." doc
  "Units" category
  a _q :> x
  op {
    "add" [ x b + ]
    "sub" [ x b - ]
    "mul" [ x b * ]
    [ x b / ]
  } case
  as _show ;

META: arith
  use-when "You want to add, subtract, multiply or divide two quantities written as text, such as 5[m] and 3[s], with the units checked." ;
  param b "The second quantity, written the same way as the data input." ;
  param op "The operation: add, sub, mul or div (the data input is on the left)." ;
  param as "exact prints fractions as n/d; decimal prints the value as a decimal number." ;
  expects "A quantity in brackets, such as 5[m]" ;
  see-also convert ;
;

\ ---- temperatures and their differences ----

\ A temperature on a scale; a quantity of another kind is E_UNITS, as qty:convert says it.
: _temperature ( t:str -- ext{qty} )
  t _q :> q q "K" qty:convert drop q ;

\ The unit of a difference: a step of degF is one of degR, and a step of degC is one of K.
: _step ( unit:str -- str )
  unit { "degC" [ "K" ] "degF" [ "degR" ] [ unit ] } case ;

: temperature-difference ( t:str from:str as:choice{exact|decimal}=exact -- str )
  "How much warmer one temperature is than another, exactly: 100[degC] from 20[degC] is 80[K], and 212[degF] from 32[degF] is 180[degR]. A difference is not a temperature, so it is written in kelvins, whose steps are those of degC, or in degrees Rankine, whose steps are those of degF, by the scale of the data input. The two may be on different scales. The result is negative where the data input is the colder one." doc
  "Units" category
  t _temperature :> warm
  warm qty:base from _temperature qty:base - warm qty:unit _step qty:convert as _show ;

META: temperature-difference
  use-when "You have two temperatures in degC or degF and want the difference between them, for a heat or expansion formula." ;
  param from "The temperature to measure from, such as 20[degC]." ;
  param as "exact prints fractions as n/d; decimal prints the value as a decimal number." ;
  expects "A temperature such as 100[degC]" ;
  see-also temperature-change convert ;
;

: temperature-change ( t:str by:str as:choice{exact|decimal}=exact -- str )
  "A temperature made warmer by a difference, on its own scale and exactly: 20[degC] by 15[K] is 35[degC], and 20[degC] by 18[degF] is 30[degC]. In by, degC and degF count steps of their scale, not a temperature: 5[degC] is a change of 5 kelvins. A negative one cools. A result below absolute zero is E_RANGE." doc
  "Units" category
  t _temperature :> start
  by _temperature :> d
  start qty:base d qty:value d qty:unit _step qty:make qty:base + :> sum
  sum qty:value 0 < [ "the result is below absolute zero" fail-range ] when
  sum start qty:unit qty:convert as _show ;

META: temperature-change
  use-when "You have a temperature in degC or degF and want it after warming or cooling by a number of degrees." ;
  param by "The change, such as 15[K], 15[degC] or -10[degF]." ;
  param as "exact prints fractions as n/d; decimal prints the value as a decimal number." ;
  expects "A temperature such as 20[degC]" ;
  see-also convert ;
;

\ ---- reading a quantity ----

: dimension ( q:str -- str )
  "The dimension of a quantity as exponents of the seven SI base dimensions, in the order L M T I Th N J: L M T^-2 for a force, and 1 for a plain number or an angle." doc
  "Units" category
  q _q qty:dimension ;

META: dimension
  use-when "You have a quantity and want to know what it measures (length, force, ...), for example before converting or adding it." ;
  expects "A quantity in brackets, such as 9.81[m/s^2]" ;
  see-also unit ;
;

: unit ( q:str -- str )
  "The canonical text of the unit of a quantity, so 2[m*kg/s^2] gives kg*m/s^2, and 2[1] gives 1." doc
  "Units" category
  q _q qty:unit ;

META: unit
  use-when "You have a quantity and want only its unit, written in the canonical form." ;
  expects "A quantity in brackets, such as 9.81[m/s^2]" ;
  see-also value ;
;

: value ( q:str -- str )
  "The number of a quantity, in its own unit: 9.81 for 9.81[m/s^2], the complex number 3+4i for (3+4i)[ohm]. It is not converted." doc
  "Units" category
  q _q qty:value math:show ;

META: value
  use-when "You have a quantity and want only its number, to use in a calculation." ;
  expects "A quantity in brackets, such as 9.81[m/s^2]" ;
;

\ ---- constants ----

: constant ( name:str -- str )
  "A physical constant of the base and constants libraries as a quantity: c0 gives 299792458[m/s]. The value is whole when it is, else the nearest decimal. A constant that is measured has a second line with its year and its standard uncertainty in the same unit, for example year=2022, u=1.5e-15[m^3/kg/s^2] for G_N. The names are the ones of unitlib:constants: c0, h_P, e_c, k_B, N_A, g_n, m_e, G_N and so on; an unknown name is E_RANGE." doc
  "Units" category
  name util:trim-space :> n
  n _lib qty:const :> q
  q qty:value type "int" = [ q ] [ q math:>num ] if math:show :> shown
  n _attrs :> attrs
  attrs "year" _attr :> year
  attrs "u" _attr :> u
  q qty:unit :> unit-text
  unit-text "1" = [ "" ] [ "[" unit-text cat "]" cat ] if :> bracket
  u len 0 > [ u str>num value:to-text bracket cat ] [ "" ] if :> uncertainty
  {
    [ attrs len 0 = ] [ shown ]
    [ u len 0 = ] [ shown "\nyear=" cat year cat ]
    [ year len 0 = ] [ shown "\nu=" cat uncertainty cat ]
    [ shown "\nyear=" cat year cat ", u=" cat uncertainty cat ]
  } cond ;

META: constant
  use-when "You want a physical constant such as c0, h_P or G_N as a quantity, with its year and uncertainty when it is measured." ;
  expects "The name of a constant, such as c0 or G_N" ;
  see-also convert ;
;
