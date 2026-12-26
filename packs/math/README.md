# math pack

Exact fractions (`rat`), complex numbers (`cplx`) and matrices (`matrix`) for Forge, with generic arithmetic and
elementary functions on them. Specification: `docs/MATH.md` in the Forge repository. The pack is on channel `stable`, off by
default; every option and word below is read from `manifest.json` and `vocab/`.

## `cplx`: complex numbers

A complex number has two parts, each an `int`, a `rat` or a `num`; the two parts are of one family: both exact, or
both `num` (a `num` part makes both `num`, MATH.md section 5.5). Text form: `3+4i`, `-i`, `2i`, `1/2-3/4i`,
`1.5e-3+2.0i`, written real part first (`4i+3` is not accepted); literal `cplx"1+2i"`.

- **Demotion.** A result whose imaginary part is an exact zero or a `num` `+0` is its real part. A `num` `-0` is kept: it
  puts a result on the lower side of a cut (`-0.0i` in the text). A real `x` lifts to `x + 0i` with imaginary part `+0`
  (exact for an exact `x`), so demotion and lifting are inverses. Literals and `fromText` do not demote
  (`cplx"3+0i"` is a `cplx`); `cplx:norm` demotes it.
- **An exact zero is read as `+0`.** On a cut an exact operand takes the side of `+0`: above a horizontal cut, to the
  right of a vertical one (the "continuity from above" of MATH.md section 6.1, the same rule for every cut).
- **Angles.** See "Angles" below. A complex operand of `sin`, `cos`, `tan` is in radians (its imaginary part has no
  angle); `cplx:polar` reads its argument per `math.angle`.
- **Exactness.** `+ - * /`, `neg`, `pow` with an `int` exponent, `abs` and `sqrt` are exact on exact parts where an exact
  result exists (`abs(3+4i) = 5`, `sqrt(3+4i) = 2+i`, `sqrt(-4+0i) = 2i`). The other functions are approximate; with
  `math.mode` `exact` an exact operand with no exact result is `E_RANGE` ("no exact result"). `fpow` always approximates.
- **No order.** `compare`, `<`, `min`, `floor`... on a `cplx` are `E_TYPE`.

### Angles (`math.angle`)

`math.angle` (`rad`, the default, or `deg`) is the unit of the real angles a math function reads and returns:

- Read: `sin`, `cos`, `tan` of a `rat`, and the argument of `cplx:polar`.
- Returned: a real result of `asin`, `acos`, `atan`, `atan2` on a `rat` operand, and of `math:arg` (on a fraction, a
  complex number, a matrix cell, or a plain number), in degrees in `deg` mode.
- Exact degrees, in both `math.mode` values: `asin`/`acos` of 0, +-1/2, +-1; `atan` of 0, +-1; `atan2` on the axes and
  diagonals (`atan2(0, 0)` is 0); `math:arg` of a real or of an exact Gaussian point on an axis or a diagonal (`-1 math:arg`
  is the `int` 180, `cplx"1+i" math:arg` is 45). Otherwise `E_RANGE` ("no exact result") in exact mode, and in approx mode
  the `num` `radians * 180 / pi`, computed once.
- Always radians: any complex result of an inverse function (a `cplx` operand, or a `rat` outside [-1, 1] with
  `math.complex` true), including one that demotes to a real. Plain-number core words are unaffected by every option.

### Branch cuts of the principal values (MD8)

The convention is ISO C99 Annex G and Kahan, "Branch cuts for complex elementary functions": a function is continuous
on its cut with the side that the sign of a zero part names (`+0`: above, or to the right; `-0`: below, or to the left).
`x`, `y` are real. `L(x) = acosh|x| = ln(|x| + sqrt(x^2 - 1))`.

| Function                            | Cut                                           | Value at `+0` (above / right; also an exact operand)                                                                                                    | Value at `-0` (below / left)                             | Branch point or pole                                                                                                   |
| ----------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `sqrt`                              | negative real axis `x < 0`                    | `x + 0i -> +i sqrt(-x)`; `sqrt(-4+0i) = 2i`                                                                                                             | `x - 0i -> -i sqrt(-x)`; `sqrt(-4-0i) = -2i`             | `0`: `sqrt(0 +- 0i) = 0 +- 0i` (the sign is kept)                                                                      |
| `ln`                                | negative real axis `x < 0`, `Im` in (-pi, pi] | `ln(-x) + pi i`; `ln(-1+0i) = pi i`                                                                                                                     | `ln(-x) - pi i`; `ln(-1-0i) = -pi i`                     | `0`: `E_RANGE` (logarithmic singularity)                                                                               |
| `log2`, `log10`                     | as `ln`                                       | `ln(z)/ln 2`, `ln(z)/ln 10`; `log2(-8+0i) = 3 + (pi/ln 2)i`                                                                                             | the same with `-pi`                                      | `0`: `E_RANGE`                                                                                                         |
| `fpow` (`exp(w ln z)`)              | the base on the negative real axis, as `ln`   | `(-8)^(1/3) = 1 + i sqrt 3`; `(-4)^(1/2) = 2i`                                                                                                          | `(-8)^(1/3) = 1 - i sqrt 3`                              | `0^w = 0` if `Re w > 0`, `0^0 = 1`, otherwise `E_RANGE`. An integer-valued real `w` is repeated multiplication: no cut |
| `asin`                              | `x < -1` and `x > 1`                          | `sign(x) pi/2 + i L(x)`: `asin(2+0i) = pi/2 + 1.3170i`, `asin(-2+0i) = -pi/2 + 1.3170i`                                                                 | `sign(x) pi/2 - i L(x)`                                  | `+-1`: `asin(1 +- 0i) = pi/2 +- 0i`, `asin(-1 +- 0i) = -pi/2 +- 0i`                                                    |
| `acos`                              | `x < -1` and `x > 1`                          | `(0 if x > 1, pi if x < -1) - i L(x)`: `acos(2+0i) = -1.3170i`, `acos(-2+0i) = pi - 1.3170i`                                                            | `(0 or pi) + i L(x)`                                     | `1`: `acos(1 +- 0i) = 0 -+ 0i`; `-1`: `acos(-1 +- 0i) = pi -+ 0i`                                                      |
| `atan`                              | imaginary axis `y < -1` and `y > 1`           | `atan(+0 + iy) = pi/2 + i (1/2) ln((y+1)/(y-1))` for `y > 1` (`atan(+0+2i) = pi/2 + 0.5493i`) and `pi/2 - i (1/2) ln((\|y\|+1)/(\|y\|-1))` for `y < -1` | the real part is `-pi/2`, the imaginary part is the same | `+-i`: `E_RANGE` (pole)                                                                                                |
| `exp`, `sin`, `cos`, `sinh`, `cosh` | none (entire)                                 |                                                                                                                                                         |                                                          |                                                                                                                        |
| `tan`, `tanh`                       | none (meromorphic)                            |                                                                                                                                                         |                                                          | the poles are not representable as doubles                                                                             |

`log2` and `log10` of a negative `rat` with `math.complex` true (the `rat` kind's edit) follow the `ln` row: `ln(-2) = ln 2 + pi i`,
`asin(3/2)` and `acos(-2)` the `asin` and `acos` rows at `+0`; with exact `math.mode` they are `E_RANGE` ("no exact result"),
with `approx` a `cplx` with `num` parts. `sqrt` of a negative `rat` is `i sqrt(-x)`, exact when `-x` is a square of a fraction
(`sqrt(-4) = 2i`, `sqrt(-1/4) = 1/2i`).

### How each vector is derived and checked

Every value in the table is a closed form derived from the convention, written in the tests from `Math` functions
(`Math.PI`, `Math.acosh`, `Math.log`), not copied from another implementation. `test/helpers/cuts.ts` lists them, and each
is checked three ways in `src/kinds/cplx/funcs.test.ts` and, through the kind and its words, in `test/cplx.test.ts`:

1. the value at `+0` and at `-0` equals the closed form, with the sign of a zero part checked with `Object.is`;
2. it equals the limit from its side, evaluated off the cut (`1e-9` away) where the formulas carry no signed zero;
3. the inverse function returns the point from both sides (`sin(asin z) = z`, `exp(ln z) = z`, `r^2 = z`, `r^3 = z`).

On the real axis every function agrees with JavaScript's `Math`; on seeded points `exp(ln z) = z`, `sqrt(z)^2 = z`,
`sin^2 + cos^2 = 1`, `cosh^2 - sinh^2 = 1`, `sin(asin z) = z`, `cos(acos z) = z`, `tan(atan z) = z`.
