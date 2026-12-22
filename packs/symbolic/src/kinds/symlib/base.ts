/*
 * Copyright 2026 Darkcollective, LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/*
 * The base library `symlib:base` (MATH.md section 7.2): the rules `simplify` and `expand` read, as a `symlib` text. The text
 * is data kept in this file (no generator step to keep in step); each rule carries the identity it states, and
 * `docs/MATH.md` section 7.2 lists the same rules (a test compares them). The function table (`fn` section) and the
 * rest of the simplification rules come with M4.8, which adds a vector per entry.
 *
 * Every rule is an identity for all values of the variables it holds (complex included) wherever both sides are defined,
 * or carries a condition that makes it one. Left out on purpose, because they hold only for real arguments and a
 * variable here may be complex: `ln(exp(x)) = x` for a symbol, `sqrt(x^2) = abs(x)`, `ln(x^n) = n*ln(x)`, `ln(x*y)`,
 * `asin(sin(x)) = x` and `atan(tan(x)) = x`. (MD9 decides side conditions of solutions, not of simplification.)
 * Cancelling a common factor of a quotient needs the polynomial gcd and is not among these rules.
 */
import { parseSymlib } from "./parse.js";
import type { SymlibPayload } from "../../kernel/types.js";

/** The text of the base library. */
export const BASE_TEXT = `# The base rule library of the symbolic kernel. A rule: lhs -> rhs [if condition]; ?x is a pattern variable.
# Rules are tried in order and the first that applies wins.

[simplify]
# Pythagorean identities
sin(?u)^2 + cos(?u)^2 -> 1                          # sin^2 u + cos^2 u = 1
?c*sin(?u)^2 + ?c*cos(?u)^2 -> ?c                   # c sin^2 u + c cos^2 u = c
1 - sin(?u)^2 -> cos(?u)^2                          # 1 - sin^2 u = cos^2 u
1 - cos(?u)^2 -> sin(?u)^2                          # 1 - cos^2 u = sin^2 u
cosh(?u)^2 - sinh(?u)^2 -> 1                        # cosh^2 u - sinh^2 u = 1
# Values at 0, pi and pi/2
sin(0) -> 0                                         # sin 0 = 0
cos(0) -> 1                                         # cos 0 = 1
tan(0) -> 0                                         # tan 0 = 0
asin(0) -> 0                                        # asin 0 = 0
atan(0) -> 0                                        # atan 0 = 0
sinh(0) -> 0                                        # sinh 0 = 0
cosh(0) -> 1                                        # cosh 0 = 1
tanh(0) -> 0                                        # tanh 0 = 0
sin(pi) -> 0                                        # sin pi = 0
cos(pi) -> -1                                       # cos pi = -1
tan(pi) -> 0                                        # tan pi = 0
sin(pi/2) -> 1                                      # sin(pi/2) = 1
cos(pi/2) -> 0                                      # cos(pi/2) = 0
# Parity: the odd functions and the even ones of a negative number or product
sin(?n) -> -sin(-?n) if num?(?n) and lt(?n, 0)      # sin(-t) = -sin t
sin(?c*?u) -> -sin(-?c*?u) if num?(?c) and lt(?c, 0)
tan(?n) -> -tan(-?n) if num?(?n) and lt(?n, 0)      # tan(-t) = -tan t
tan(?c*?u) -> -tan(-?c*?u) if num?(?c) and lt(?c, 0)
asin(?n) -> -asin(-?n) if num?(?n) and lt(?n, 0)    # asin(-t) = -asin t
asin(?c*?u) -> -asin(-?c*?u) if num?(?c) and lt(?c, 0)
atan(?n) -> -atan(-?n) if num?(?n) and lt(?n, 0)    # atan(-t) = -atan t
atan(?c*?u) -> -atan(-?c*?u) if num?(?c) and lt(?c, 0)
sinh(?n) -> -sinh(-?n) if num?(?n) and lt(?n, 0)    # sinh(-t) = -sinh t
sinh(?c*?u) -> -sinh(-?c*?u) if num?(?c) and lt(?c, 0)
tanh(?n) -> -tanh(-?n) if num?(?n) and lt(?n, 0)    # tanh(-t) = -tanh t
tanh(?c*?u) -> -tanh(-?c*?u) if num?(?c) and lt(?c, 0)
cos(?n) -> cos(-?n) if num?(?n) and lt(?n, 0)       # cos(-t) = cos t
cos(?c*?u) -> cos(-?c*?u) if num?(?c) and lt(?c, 0)
cosh(?n) -> cosh(-?n) if num?(?n) and lt(?n, 0)     # cosh(-t) = cosh t
cosh(?c*?u) -> cosh(-?c*?u) if num?(?c) and lt(?c, 0)
# Inverse pairs
sin(asin(?u)) -> ?u                                 # sin(asin u) = u
cos(acos(?u)) -> ?u                                 # cos(acos u) = u
tan(atan(?u)) -> ?u                                 # tan(atan u) = u
exp(ln(?u)) -> ?u                                   # exp(ln u) = u
ln(exp(?n)) -> ?n if num?(?n)                       # ln(exp x) = x for a real number x
sqrt(?u)^2 -> ?u                                    # sqrt(u)^2 = u
# exp and ln
exp(0) -> 1                                         # exp 0 = 1
ln(1) -> 0                                          # ln 1 = 0
ln(e) -> 1                                          # ln e = 1
exp(?a)*exp(?b) -> exp(?a+?b)                       # exp a * exp b = exp(a+b)
exp(?u)^?n -> exp(?n*?u) if int?(?n)                # exp(u)^n = exp(n u) for an integer n
# Square roots and absolute values
sqrt(0) -> 0                                        # sqrt 0 = 0
sqrt(1) -> 1                                        # sqrt 1 = 1
abs(0) -> 0                                         # abs 0 = 0
abs(?n) -> ?n if num?(?n) and gt(?n, 0)             # abs x = x for a positive number
abs(?n) -> -?n if num?(?n) and lt(?n, 0)            # abs x = -x for a negative number
abs(abs(?u)) -> abs(?u)                             # abs(abs u) = abs u
# Powers
(?u^?a)^?n -> ?u^(?a*?n) if int?(?n)                # (u^a)^n = u^(a n) for an integer n
1^?u -> 1                                           # 1^u = 1
i^2 -> -1                                           # i^2 = -1
i^3 -> -i                                           # i^3 = -i
i^4 -> 1                                            # i^4 = 1
i^-1 -> -i                                          # 1/i = -i
i^-2 -> -1                                          # i^-2 = -1
i^-3 -> i                                           # i^-3 = i
i^-4 -> 1                                           # i^-4 = 1
i^?n -> i^(?n-4) if int?(?n) and gt(?n, 4)          # i^n = i^(n-4)
i^?n -> i^(?n+4) if int?(?n) and lt(?n, -4)         # i^n = i^(n+4)

[expand]
exp(?a+?b) -> exp(?a)*exp(?b)                       # exp(a+b) = exp a * exp b
sin(2*?u) -> 2*sin(?u)*cos(?u)                      # sin 2u = 2 sin u cos u
cos(2*?u) -> cos(?u)^2 - sin(?u)^2                  # cos 2u = cos^2 u - sin^2 u
ln(?c*?u) -> ln(?c) + ln(?u) if num?(?c) and gt(?c, 0)  # ln(c u) = ln c + ln u for a positive number c
`;

let base: SymlibPayload | undefined;

/** The base library, parsed on first use; a payload is immutable, so one value serves every run. */
export function baseLibrary(): SymlibPayload {
  base ??= parseSymlib(BASE_TEXT);
  return base;
}
