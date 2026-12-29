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
 * The parser of the `sym` text grammar (MATH.md section 6.3, SYMBOLIC.md section 3.2), dependency-free like `canon.ts`.
 *
 *   expr    = sum ;  sum = term { ("+" | "-") term } ;  term = factor { ("*" | "/") factor } ;
 *   factor  = "-" factor | power ;  power = atom [ "^" factor ] ;
 *   atom    = number | name | "?" name | name "(" [ expr { "," expr } ] ")" | "(" expr ")" | quantity ;
 *   quantity = number "[" unit "]" | "(" complex ")" "[" unit "]" ;
 *   top     = expr [ "=" expr ] [ "|" binding { "," binding } ] ;   binding = name "=" expr ;
 *
 * `^` is right-associative and binds tighter than the unary minus (`-x^2` is `-(x^2)`), and its exponent may carry a
 * minus (`x^-1`, `2^-3^2` is `2^-(3^2)`). There is no implicit multiplication (`2x`, `2 x`, `x y` and `)(` are errors at
 * the second operand). A number is an int (`12`), or a num when it has a fraction or an exponent (`1.5`, `1e-3`, `1e+21`:
 * what the language prints); `1/2` is the division of two ints and so the fraction. A quantity is read by the qty kind
 * from the text from its number (or parenthesised complex number) to the closing `]`; so `1/2[m]` is `1/(2[m])`, and the
 * fraction 1/2 in metres is written `(1/2)[m]`. `?x` is a pattern variable, read only when `allowPattern` is set in the
 * `Env` (the rules of a symlib). The bindings after `|` are read only when asked for (`parseWithBindings`).
 *
 * The parser is an operator-precedence parser over an explicit operator stack and value stack (no recursion), and builds
 * sums and products as open lists that are closed once, so `a+b+c+...` of 20 000 terms is linear. Errors are `E_COERCE`
 * with `detail.offset`, the UTF-16 offset of the first character that no reading allows. Limits are checked before work:
 * the text length first, then each name, each integer literal, the nesting depth and the node count as they appear.
 */
import { ForgeError } from "@forge/lang";
import type { Value } from "@forge/lang";
import {
  checkVarName,
  coerceError,
  limitError,
  mkAdd,
  mkConst,
  mkEq,
  mkFn,
  mkMul,
  mkNeg,
  mkPow,
  mkVal,
  mkVar,
} from "./canon.js";
import { COMPARISONS } from "./valuefns.js";
import type { Env } from "./canon.js";
import { CONST_NAMES, MAX_BINDINGS, MAX_DEPTH, MAX_TEXT } from "./types.js";
import type { SymNode } from "./types.js";

/** An expression and, when it was asked for, its bindings in text order. */
export interface Parsed {
  readonly root: SymNode;
  readonly bindings: readonly (readonly [name: string, value: SymNode])[];
}

const T = {
  Val: "val",
  Name: "name",
  LP: "(",
  RP: ")",
  Comma: ",",
  Plus: "+",
  Minus: "-",
  Star: "*",
  Slash: "/",
  Caret: "^",
  Eq: "=",
  Bar: "|",
  Bang: "!",
  Cmp: "compare",
} as const;
type TokType = (typeof T)[keyof typeof T];

interface Tok {
  readonly t: TokType;
  readonly start: number;
  readonly end: number;
  readonly v?: Value;
  readonly s?: string;
}

const isDigit = (c: number): boolean => c >= 48 && c <= 57;
const NAME_START = /[\p{L}_]/u;
const NAME_PART = /[\p{L}\p{N}_]/u;

/** An integer literal of more digits is refused before the big integer is made: ceil(65536 * log10(2)) + 2, the digits of
 * the default `maxIntBits`; the exact bit bound is enforced by `intOf`. */
const MAX_DIGITS = 19_731;

function tokenize(text: string, env: Env): Tok[] {
  const toks: Tok[] = [];
  const parens: number[] = [];
  const ops = env.ops;
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 32 || c === 9 || c === 10 || c === 13) {
      i++;
      continue;
    }
    const start = i;
    if (isDigit(c)) {
      let j = i + 1;
      while (j < n && isDigit(text.charCodeAt(j))) j++;
      let isNum = false;
      if (text.charCodeAt(j) === 46 /* . */ && j + 1 < n && isDigit(text.charCodeAt(j + 1))) {
        j += 2;
        while (j < n && isDigit(text.charCodeAt(j))) j++;
        isNum = true;
      }
      const e = text.charCodeAt(j);
      if (e === 101 || e === 69) {
        let k = j + 1;
        const sgn = text.charCodeAt(k);
        if (sgn === 43 || sgn === 45) k++;
        if (k < n && isDigit(text.charCodeAt(k))) {
          while (k < n && isDigit(text.charCodeAt(k))) k++;
          j = k;
          isNum = true;
        }
      }
      let value: Value;
      const body = text.slice(i, j);
      if (isNum) {
        const x = Number(body);
        if (!Number.isFinite(x))
          throw coerceError("a number is too large", start, { reason: "range" });
        value = ops.numOf(x);
      } else {
        if (body.replace(/^0+/, "").length > MAX_DIGITS) {
          throw limitError("digits in a number", MAX_DIGITS, body.length, { offset: start });
        }
        value = ops.intOf(BigInt(body));
      }
      let end = j;
      if (text.charCodeAt(j) === 91 /* [ */) {
        const close = text.indexOf("]", j + 1);
        if (close < 0) throw coerceError("a closing ] is expected", n, { reason: "unit" });
        value = readQty(env, text, start, close + 1);
        end = close + 1;
      }
      toks.push({ t: T.Val, start, end, v: value });
      i = end;
      env.meter.add(1);
      continue;
    }
    const cp0 = text.codePointAt(i) as number;
    if (c === 63 /* ? */ || NAME_START.test(String.fromCodePoint(cp0))) {
      let j = i;
      if (c === 63) {
        j++;
        const nx = j < n ? (text.codePointAt(j) as number) : -1;
        if (nx < 0 || !NAME_START.test(String.fromCodePoint(nx))) {
          throw coerceError("a ? must be followed by a name", i, { reason: "pattern" });
        }
      }
      j += (text.codePointAt(j) as number) > 0xffff ? 2 : 1;
      while (j < n) {
        const cp = text.codePointAt(j) as number;
        if (!NAME_PART.test(String.fromCodePoint(cp))) break;
        j += cp > 0xffff ? 2 : 1;
      }
      toks.push({ t: T.Name, start, end: j, s: text.slice(i, j) });
      i = j;
      env.meter.add(1);
      continue;
    }
    let t: TokType | undefined;
    switch (c) {
      case 40:
        t = T.LP;
        break;
      case 41:
        t = T.RP;
        break;
      case 44:
        t = T.Comma;
        break;
      case 43:
        t = T.Plus;
        break;
      case 45:
        t = T.Minus;
        break;
      case 42:
        t = T.Star;
        break;
      case 47:
        t = T.Slash;
        break;
      case 94:
        t = T.Caret;
        break;
      case 61:
      case 60 /* < */:
      case 62 /* > */: {
        const two = text.slice(i, i + 2);
        const op = Object.hasOwn(COMPARISONS, two) ? two : (text[i] as string);
        if (op === "=") {
          t = T.Eq;
          break;
        }
        toks.push({ t: T.Cmp, start, end: i + op.length, s: COMPARISONS[op] as string });
        i += op.length;
        env.meter.add(1);
        continue;
      }
      case 33 /* ! */:
        if (text.charCodeAt(i + 1) === 61) {
          throw coerceError(
            "!= can be read two ways: write <> for not equal, or a space between ! and = after a factorial",
            i,
            { reason: "character" },
          );
        }
        t = T.Bang;
        break;
      case 124:
        t = T.Bar;
        break;
      default:
        break;
    }
    if (t === undefined) {
      const ch = String.fromCodePoint(text.codePointAt(i) as number);
      throw coerceError(`unexpected character '${ch}'`, i, { reason: "character" });
    }
    if (t === T.LP) parens.push(toks.length);
    if (t === T.RP) {
      const open = parens.pop();
      if (
        open !== undefined &&
        text.charCodeAt(i + 1) === 91 /* [ */ &&
        toks[open - 1]?.t !== T.Name
      ) {
        // `( complex )[unit]` is a quantity: the qty kind reads the text from the `(`
        const close = text.indexOf("]", i + 2);
        if (close < 0) throw coerceError("a closing ] is expected", n, { reason: "unit" });
        const from = (toks[open] as Tok).start;
        const value = readQty(env, text, from, close + 1);
        toks.length = open;
        toks.push({ t: T.Val, start: from, end: close + 1, v: value });
        i = close + 1;
        env.meter.add(1);
        continue;
      }
    }
    toks.push({ t, start, end: i + 1 });
    i++;
    env.meter.add(1);
  }
  return toks;
}

/** Reads `text[from, to)` as a quantity; an `E_COERCE` of the qty kind is moved to an offset in the whole text. */
function readQty(env: Env, text: string, from: number, to: number): Value {
  try {
    return env.ops.readQty(text.slice(from, to));
  } catch (e) {
    if (e instanceof ForgeError && e.code === "E_COERCE") {
      const d = (e.detail ?? {}) as Record<string, unknown>;
      const off = typeof d["offset"] === "number" ? d["offset"] : 0;
      throw new ForgeError({
        code: "E_COERCE",
        message: e.message,
        detail: { ...d, offset: from + off, kind: "sym" },
      });
    }
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The operator-precedence parser
// ---------------------------------------------------------------------------------------------------------------------

/** A sum or a product still being collected; closed (canonicalised) once, when something else uses it. */
class Open {
  constructor(
    readonly t: "add" | "mul",
    readonly items: SymNode[],
  ) {}
}
type Item = SymNode | Open;

type OpName = "+" | "-" | "*" | "/" | "^" | "neg" | "compare";
const PREC: Record<OpName, number> = { compare: 0, "+": 1, "-": 1, "*": 2, "/": 2, neg: 3, "^": 4 };

type Frame =
  | { readonly k: "op"; readonly op: OpName; readonly off: number; readonly name?: string }
  | { readonly k: "paren"; readonly off: number }
  | { readonly k: "call"; readonly name: string; readonly off: number; readonly args: SymNode[] };

function parseRange(
  env: Env,
  text: string,
  toks: readonly Tok[],
  from: number,
  to: number,
  allowEq: boolean,
): SymNode {
  const values: Item[] = [];
  const frames: Frame[] = [];
  let expectOperand = true;
  let eqLeft: SymNode | undefined;
  let nest = 0;
  const close = (v: Item): SymNode =>
    v instanceof Open ? (v.t === "add" ? mkAdd(env, v.items) : mkMul(env, v.items)) : v;
  const pop = (): Item => values.pop() as Item;
  const apply = (op: OpName, name?: string): void => {
    if (op === "compare") {
      const right = close(pop());
      values.push(mkFn(env, name as string, [close(pop()), right]));
      return;
    }
    if (op === "neg") {
      values.push(mkNeg(env, close(pop())));
      return;
    }
    const r = pop();
    const l = pop();
    switch (op) {
      case "^":
        values.push(mkPow(env, close(l), close(r)));
        return;
      case "+":
      case "-": {
        const term = op === "+" ? close(r) : mkNeg(env, close(r));
        if (l instanceof Open && l.t === "add") {
          l.items.push(term);
          values.push(l);
        } else values.push(new Open("add", [close(l), term]));
        return;
      }
      default: {
        // `a/b` is `a * b^-1`: the divisor joins the product as `pow[b, -1]` (or its folded fraction)
        const factor = op === "*" ? close(r) : mkPow(env, close(r), mkVal(env, env.ops.intOf(-1n)));
        if (l instanceof Open && l.t === "mul") {
          l.items.push(factor);
          values.push(l);
        } else values.push(new Open("mul", [close(l), factor]));
      }
    }
  };
  const reduceWhile = (pred: (op: OpName) => boolean): void => {
    for (;;) {
      const top = frames[frames.length - 1];
      if (top === undefined || top.k !== "op" || !pred(top.op)) return;
      frames.pop();
      apply(top.op, top.name);
    }
  };
  const reduceAll = (): void => reduceWhile(() => true);
  const end = to < toks.length ? (toks[to] as Tok).start : text.length;

  for (let i = from; i < to; i++) {
    const tok = toks[i] as Tok;
    if (expectOperand) {
      switch (tok.t) {
        case T.Val:
          values.push(mkVal(env, tok.v as Value));
          expectOperand = false;
          break;
        case T.Name: {
          const name = tok.s as string;
          const next = toks[i + 1];
          if (i + 1 < to && next !== undefined && next.t === T.LP && next.start === tok.end) {
            if (name.startsWith("?"))
              throw coerceError("a pattern variable is not a function", tok.start, {
                reason: "pattern",
              });
            frames.push({ k: "call", name, off: tok.start, args: [] });
            nest++;
            if (nest > MAX_DEPTH)
              throw limitError("levels of nesting", MAX_DEPTH, nest, { offset: tok.start });
            i++;
          } else if ((CONST_NAMES as readonly string[]).includes(name)) {
            values.push(mkConst(env, name as "pi" | "e" | "i"));
            expectOperand = false;
          } else {
            try {
              values.push(mkVar(env, name));
            } catch (e) {
              throw withOffset(e, tok.start);
            }
            expectOperand = false;
          }
          break;
        }
        case T.LP:
          frames.push({ k: "paren", off: tok.start });
          nest++;
          if (nest > MAX_DEPTH)
            throw limitError("levels of nesting", MAX_DEPTH, nest, { offset: tok.start });
          break;
        case T.Minus:
          frames.push({ k: "op", op: "neg", off: tok.start });
          break;
        case T.RP: {
          const top = frames[frames.length - 1];
          if (
            top !== undefined &&
            top.k === "call" &&
            top.args.length === 0 &&
            i > from &&
            (toks[i - 1] as Tok).t === T.LP
          ) {
            frames.pop();
            nest--;
            values.push(buildCall(env, top));
            expectOperand = false;
            break;
          }
          throw coerceError("an expression is expected", tok.start, { reason: "operand" });
        }
        default:
          throw coerceError("an expression is expected", tok.start, { reason: "operand" });
      }
      continue;
    }
    switch (tok.t) {
      case T.Plus:
      case T.Minus:
      case T.Star:
      case T.Slash: {
        const op: OpName =
          tok.t === T.Plus ? "+" : tok.t === T.Minus ? "-" : tok.t === T.Star ? "*" : "/";
        reduceWhile((o) => PREC[o] >= PREC[op]);
        frames.push({ k: "op", op, off: tok.start });
        expectOperand = true;
        break;
      }
      case T.Caret:
        frames.push({ k: "op", op: "^", off: tok.start }); // right associative: nothing is reduced
        expectOperand = true;
        break;
      case T.Bang:
        // the factorial of what stands just before it: 2^3! is 2^(3!)
        values.push(mkFn(env, "factorial", [close(pop())]));
        break;
      case T.Cmp: {
        reduceWhile((o) => o !== "compare");
        if (frames[frames.length - 1]?.k === "op") {
          throw coerceError("two comparisons in a row: compare two numbers at a time", tok.start, {
            reason: "comparison",
          });
        }
        frames.push({ k: "op", op: "compare", off: tok.start, name: tok.s as string });
        expectOperand = true;
        break;
      }
      case T.RP: {
        reduceAll();
        const top = frames.pop();
        if (top === undefined || top.k === "op")
          throw coerceError("unmatched )", tok.start, { reason: "paren" });
        nest--;
        if (top.k === "paren") break;
        top.args.push(close(pop()));
        values.push(buildCall(env, top));
        break;
      }
      case T.Comma: {
        reduceAll();
        const top = frames[frames.length - 1];
        if (top === undefined || top.k !== "call")
          throw coerceError("unexpected ,", tok.start, { reason: "comma" });
        top.args.push(close(pop()));
        expectOperand = true;
        break;
      }
      case T.Eq: {
        if (!allowEq || eqLeft !== undefined || frames.some((f) => f.k !== "op")) {
          const inside = allowEq && eqLeft === undefined;
          throw coerceError(
            inside ? "unexpected =: write == to compare two numbers" : "unexpected =",
            tok.start,
            { reason: "equals" },
          );
        }
        reduceAll();
        eqLeft = close(pop());
        expectOperand = true;
        break;
      }
      case T.Val:
      case T.Name:
      case T.LP:
        throw coerceError(
          "implicit multiplication is not accepted: write * between the factors",
          tok.start,
          { reason: "implicit-multiplication" },
        );
      default:
        throw coerceError("unexpected token", tok.start, { reason: "token" });
    }
  }
  if (expectOperand) {
    throw coerceError(
      from === to ? "an expression is expected" : "the expression ends too soon",
      end,
      { reason: "end" },
    );
  }
  reduceAll();
  const open = frames[frames.length - 1];
  if (open !== undefined) {
    throw coerceError(
      open.k === "call" ? "a closing ) is expected for this call" : "a closing ) is expected",
      open.off,
      {
        reason: "paren",
      },
    );
  }
  const last = close(pop());
  return eqLeft === undefined ? last : mkEq(env, eqLeft, last);
}

function buildCall(env: Env, f: Extract<Frame, { k: "call" }>): SymNode {
  try {
    return mkFn(env, f.name, f.args);
  } catch (e) {
    throw withOffset(e, f.off);
  }
}

/** An `E_COERCE` built without a position (offset 0) gets the offset of the token that caused it. */
function withOffset(e: unknown, offset: number): unknown {
  if (e instanceof ForgeError && e.code === "E_COERCE") {
    const d = (e.detail ?? {}) as Record<string, unknown>;
    if (d["offset"] === 0 || d["offset"] === undefined) {
      return new ForgeError({
        code: "E_COERCE",
        message: e.message,
        detail: { ...d, offset, kind: "sym" },
      });
    }
  }
  return e;
}

/** Parses `text` as one expression or one equation. A `|` is an error here (use `parseWithBindings`). */
export function parse(text: string, env: Env): SymNode {
  return parseTop(text, env, false).root;
}

/** Parses `expr | x = 1, y = 2`: the expression and the bindings (at most `MAX_BINDINGS`, names distinct). */
export function parseWithBindings(text: string, env: Env): Parsed {
  return parseTop(text, env, true);
}

function parseTop(text: string, env: Env, bindings: boolean): Parsed {
  if (text.length > MAX_TEXT) throw limitError("code units of text", MAX_TEXT, text.length);
  try {
    const toks = tokenize(text, env);
    // the first `|` outside parentheses splits the expression from its bindings
    let bar = -1;
    let depth = 0;
    for (let i = 0; i < toks.length; i++) {
      const t = (toks[i] as Tok).t;
      if (t === T.LP) depth++;
      else if (t === T.RP) depth--;
      else if (t === T.Bar && depth === 0) {
        bar = i;
        break;
      }
    }
    if (bar >= 0 && !bindings) {
      throw coerceError(
        "bindings (| x = 1) are not part of an expression",
        (toks[bar] as Tok).start,
        { reason: "bindings" },
      );
    }
    const root = parseRange(env, text, toks, 0, bar < 0 ? toks.length : bar, true);
    const out: (readonly [string, SymNode])[] = [];
    if (bar >= 0) {
      const seen = new Set<string>();
      let i = bar + 1;
      for (;;) {
        const nameTok = toks[i];
        if (nameTok === undefined || nameTok.t !== T.Name) {
          throw coerceError(
            "a name is expected",
            nameTok === undefined ? text.length : nameTok.start,
            { reason: "binding" },
          );
        }
        const name = nameTok.s as string;
        checkBindingName(name, nameTok.start);
        if (seen.has(name))
          throw coerceError(`'${name}' is bound twice`, nameTok.start, {
            reason: "duplicate",
            name,
          });
        seen.add(name);
        const eq = toks[i + 1];
        if (eq === undefined || eq.t !== T.Eq) {
          throw coerceError(
            "= is expected after the name",
            eq === undefined ? text.length : eq.start,
            { reason: "binding" },
          );
        }
        let j = i + 2;
        let d = 0;
        while (j < toks.length) {
          const t = (toks[j] as Tok).t;
          if (t === T.LP) d++;
          else if (t === T.RP) d--;
          else if (t === T.Comma && d === 0) break;
          j++;
        }
        out.push([name, parseRange(env, text, toks, i + 2, j, false)]);
        if (out.length > MAX_BINDINGS) throw limitError("bindings", MAX_BINDINGS, out.length);
        if (j >= toks.length) break;
        i = j + 1;
      }
    }
    return { root, bindings: out };
  } finally {
    env.meter.flush();
  }
}

function checkBindingName(name: string, offset: number): void {
  if (name.startsWith("?"))
    throw coerceError("a pattern variable cannot be bound", offset, { reason: "pattern" });
  checkVarName(name, false, offset);
}
