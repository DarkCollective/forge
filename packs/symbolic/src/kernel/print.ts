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
 * The printer of the `sym` text grammar, dependency-free like `canon.ts`. It writes the text that `parse.ts` reads back
 * to the same canonical tree (`fromText(toText(p))` equals `p`), with the fewest parentheses the grammar allows, `*` for
 * every product, no spaces, and no division sign:
 *
 *  - an `add` writes its coefficient first, then the terms in order; a term whose coefficient is a negative int, fraction
 *    or float is written after `-` with the coefficient made positive (`x-2*y`, `x-y`), every other term after `+`;
 *  - a `mul` writes its factors joined by `*`; the coefficient -1 is a bare minus (`-x*y`), a fraction is `1/2*x`;
 *  - a `pow` is `base^exp`; the base is parenthesised unless it is a name, a constant, a call or a non-negative integer,
 *    float or quantity; the exponent unless it is one of those, a negative int or float (`x^-1`), or another `pow`;
 *  - a sum or product in a product, power or call argument position is parenthesised where precedence needs it;
 *  - a `num` leaf is written by the language's float rule (`4.0`, `1e+21`, `-0.0`), an `int` in decimal, a fraction as
 *    `1/2`, and a quantity as `2[m]`, with `(1/2)[m]` for a fractional value (the qty text `1/2[m]` would read back as
 *    `1/(2[m])` in this grammar);
 *  - a comparison is `a<b`, parenthesised inside anything but a call or an equation;
 *  - a call is `name(a,b)`, an equation `lhs=rhs`, a pattern variable `?x`.
 *
 * Iterative: an explicit work stack of text pieces and nodes. With `max` it stops as soon as the text is longer than that,
 * so a cut text of a huge tree costs the cut, not the tree.
 */
import type { NumOps } from "./canon.js";
import type { SymNode } from "./types.js";
import { COMPARISON_TEXT } from "./valuefns.js";

/** Where a node stands, which decides whether it needs parentheses. */
type Ctx = "top" | "term" | "factor" | "base" | "exp" | "arg" | "side";

type Work = string | { readonly n: SymNode; readonly c: Ctx };

/** The text of a leaf as an operand: a quantity of a fraction value is `(1/2)[m]`; a negative leaf starts with `-`. */
function leafText(ops: NumOps, v: Parameters<NumOps["text"]>[0]): string {
  const t = ops.text(v);
  if (v.tag !== "ext" || v.kind !== "qty") return t;
  // a quantity text is `value[unit]`; a value with a `/` (a fraction) is written `(value)[unit]`
  const open = t.indexOf("[");
  const value = t.slice(0, open);
  return value.includes("/") && !value.startsWith("(") ? `(${value})${t.slice(open)}` : t;
}

/** The operator of a comparison node, by its function name. */
export const comparisonText = (name: string): string | undefined =>
  Object.hasOwn(COMPARISON_TEXT, name) ? COMPARISON_TEXT[name] : undefined;

/** True when the leaf text begins with a minus sign (it cannot be a power base or follow an operator unparenthesised). */
const isNegText = (t: string): boolean => t.charCodeAt(0) === 45;

/**
 * The text of a tree, at most about `max` code units (a longer text is returned in full up to the piece that crossed
 * `max`; the caller cuts it). `Infinity` prints everything.
 */
export function printNode(ops: NumOps, root: SymNode, max = Infinity): string {
  const out: string[] = [];
  let len = 0;
  const stack: Work[] = [{ n: root, c: "top" }];
  const emit = (s: string): void => {
    out.push(s);
    len += s.length;
  };
  while (stack.length > 0 && len <= max) {
    const w = stack.pop() as Work;
    if (typeof w === "string") {
      emit(w);
      continue;
    }
    const { n, c } = w;
    const push = (items: Work[]): void => {
      for (let i = items.length - 1; i >= 0; i--) stack.push(items[i] as Work);
    };
    switch (n.t) {
      case "val": {
        const t = leafText(ops, n.v);
        const neg = isNegText(t);
        const frac = n.v.tag === "ext" && n.v.kind === "rat";
        if ((c === "base" && (neg || frac)) || (c === "exp" && frac)) emit(`(${t})`);
        else emit(t);
        break;
      }
      case "var":
      case "const":
        emit(n.name);
        break;
      case "pow": {
        const base = n.args[0];
        const exp = n.args[1];
        // `^` is right associative, so only a base needs parentheses around a power
        const wrap = c === "base";
        if (wrap) emit("(");
        push([{ n: base, c: "base" }, "^", { n: exp, c: "exp" }, ...(wrap ? [")"] : [])]);
        break;
      }
      case "fn": {
        const op = n.args.length === 2 ? comparisonText(n.name) : undefined;
        if (op !== undefined) {
          const wrap = c !== "top" && c !== "arg";
          push([
            wrap ? "(" : "",
            { n: n.args[0] as SymNode, c: "side" },
            op,
            { n: n.args[1] as SymNode, c: "side" },
            wrap ? ")" : "",
          ]);
          break;
        }
        const items: Work[] = [`${n.name}(`];
        n.args.forEach((a, i) => {
          if (i > 0) items.push(",");
          items.push({ n: a, c: "arg" });
        });
        items.push(")");
        push(items);
        break;
      }
      case "eq":
        push([{ n: n.args[0], c: "top" }, "=", { n: n.args[1], c: "top" }]);
        break;
      case "mul": {
        const wrap = c === "base" || c === "exp";
        const items: Work[] = wrap ? ["("] : [];
        const f0 = n.args[0] as SymNode;
        // the coefficient -1 is a bare minus: `-x*y`
        const minus = f0.t === "val" && ops.intValue(f0.v) === -1n;
        if (minus) items.push("-");
        n.args.forEach((a, i) => {
          if (i === 0 && minus) return;
          if (i > (minus ? 1 : 0)) items.push("*");
          items.push({ n: a, c: "factor" });
        });
        if (wrap) items.push(")");
        push(items);
        break;
      }
      case "add": {
        const wrap = c === "factor" || c === "base" || c === "exp";
        const items: Work[] = wrap ? ["("] : [];
        n.args.forEach((a, i) => {
          if (i === 0) {
            items.push({ n: a, c: "term" });
            return;
          }
          const neg = negatedTerm(ops, a);
          if (neg !== undefined) {
            items.push("-", ...neg);
          } else items.push("+", { n: a, c: "term" });
        });
        if (wrap) items.push(")");
        push(items);
        break;
      }
      case "lambda": {
        push([`(${n.params.join(",")})->`, { n: n.body, c: "top" }]);
        break;
      }
    }
  }
  return out.join("");
}

/**
 * For a term of a sum that is a product with a negative int, fraction or float coefficient, the work that writes it
 * after a `-`: the coefficient made positive (omitted when it is 1) and the other factors. Else `undefined`.
 */
function negatedTerm(ops: NumOps, a: SymNode): Work[] | undefined {
  if (a.t !== "mul") return undefined;
  const first = a.args[0] as SymNode;
  if (first.t !== "val" || !ops.isNumber(first.v) || !ops.isNegative(first.v)) return undefined;
  const items: Work[] = [];
  const pos = ops.negate(first.v);
  const one = ops.intValue(pos) === 1n;
  if (!one) items.push(ops.text(pos));
  a.args.forEach((f, i) => {
    if (i === 0) return;
    if (items.length > 0) items.push("*");
    items.push({ n: f, c: "factor" });
  });
  return items;
}
