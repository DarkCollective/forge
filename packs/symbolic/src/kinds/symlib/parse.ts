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
 * The text form of a `symlib` (MATH.md section 7.2), also `fromText`, the literal `symlib"..."` and a pipeline parameter.
 * The text is lines:
 *
 *   # a comment, from # to the end of a line (also after an entry); blank lines are ignored
 *   [simplify]                                   a section header; it may stand more than once
 *   sin(?u)^2+cos(?u)^2 -> 1                      a rule: lhs -> rhs
 *   ?a*?x+?a*?y -> ?a*(?x+?y) if num?(?a)         a rule with a condition
 *   [fn]
 *   fn sinc(?u) = sin(?u)/?u                      a function definition (only in the section `fn`)
 *
 * The sides of a rule and the body of a function are expressions of the `sym` grammar in which a name that starts with
 * `?` is a pattern variable. Every pattern variable of the right side and of the condition must occur in the left side, a
 * rule has at most `MAX_PATTERN_VARS` of them, and only `fn` entries stand in the section `fn`. A section name follows the
 * grammar of a variable name (at most 64 code points). The condition is `or` of `and` of `not` of predicates
 * (`num?`, `int?`, `rat?`, `const?`, `free(e, x)`, `neq(a, b)`, `lt(a, b)`, `gt(a, b)`), with parentheses; `if` is the
 * keyword that starts it, so a variable named `if` cannot end a right side. A function `fn name(?a, ?b) = body` has
 * distinct pattern variables as parameters, a body that mentions no other, and a name that is not a constant (`pi`, `e`,
 * `i`) or an unevaluated form (`d`, `int`, `sum`); the built-in names may be defined (the base library defines them).
 * The same function defined twice must be defined identically (the second is dropped); a different second definition
 * is `E_COERCE` (reason `conflict`).
 *
 * Every error is `E_COERCE` with `detail.offset`, the UTF-16 offset in the whole text of the first wrong character, and
 * `detail.line` (from 1), except the caps (`E_LIMIT_VALUE`): the text (`MAX_TEXT`), a line (`MAX_LINE`), the sections
 * (`MAX_SECTIONS`), the entries (`MAX_ENTRIES`), the pattern variables of a rule, and the nodes and depth of an
 * expression. Linear in the text: the text and each line are measured before anything is read.
 */
import { ForgeError } from "@forge/lang";
import { makeEnv, nameLength } from "../../kernel/canon.js";
import type { Env } from "../../kernel/canon.js";
import { parse } from "../../kernel/parse.js";
import { patternVars, sortedNames } from "../../kernel/rules.js";
import {
  CONST_NAMES,
  MAX_ENTRIES,
  MAX_LINE,
  MAX_NAME,
  MAX_NODES,
  MAX_PARAMS,
  MAX_PATTERN_VARS,
  MAX_SECTIONS,
  MAX_TEXT,
  NAME_RE,
  PATTERN_NAME_RE,
  PRED_ARITY,
  UNEVALUATED_FNS,
} from "../../kernel/types.js";
import type { Cond, PredName, SymNode, SymlibEntry, SymlibPayload } from "../../kernel/types.js";
import { defaultOps } from "../sym/payload.js";
import { buildPayload, condOperands, fnEntry, ruleEntry } from "./build.js";
import { coerce, limit } from "./errors.js";

/** The deepest nesting of parentheses and `not` in one condition. */
const MAX_COND_DEPTH = 32;

const isWs = (c: string | undefined): boolean => c === " " || c === "\t";
const isIdent = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}_?]/u.test(c);

export function parseSymlib(text: string): SymlibPayload {
  if (text.length > MAX_TEXT) throw limit("code units of text", MAX_TEXT, text.length);
  const env: Env = makeEnv(defaultOps(), { nodeCap: MAX_NODES, allowPattern: true });
  const ops = env.ops;
  const sections = new Map<string, SymlibEntry[]>();
  const fnSeen = new Map<string, string>();
  let current: string | null = null;
  let entries = 0;
  let lineNo = 0;

  const fail = (message: string, offset: number, extra?: Record<string, unknown>): ForgeError =>
    coerce(message, offset, { line: lineNo, ...extra });

  /** An error from the expression reader, moved to offsets of the whole text. */
  const shift = (e: unknown, base: number): unknown => {
    if (!(e instanceof ForgeError)) return e;
    if (e.code !== "E_COERCE" && e.code !== "E_LIMIT_VALUE") return e;
    const off = e.detail.offset;
    return e.with({
      detail: {
        ...e.detail,
        offset: (typeof off === "number" ? off : 0) + base,
        kind: "symlib",
        line: lineNo,
      },
    });
  };

  /** The expression in [a, b), trimmed. */
  const expr = (a: number, b: number): { node: SymNode; at: number } => {
    while (a < b && isWs(text[a])) a++;
    while (b > a && isWs(text[b - 1])) b--;
    if (a >= b) throw fail("an expression is expected", a);
    try {
      return { node: parse(text.slice(a, b), env), at: a };
    } catch (e) {
      throw shift(e, a);
    }
  };

  /** The index of the first `needle` at bracket depth 0 in [a, b), or -1. */
  const findArrow = (a: number, b: number): number => {
    let depth = 0;
    for (let i = a; i < b; i++) {
      const c = text[i];
      if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (depth === 0 && c === "-" && text[i + 1] === ">") return i;
    }
    return -1;
  };

  /** The index of the keyword `if` that starts a condition at depth 0 in [a, b), or -1. */
  const findIf = (a: number, b: number): number => {
    let depth = 0;
    for (let i = a; i < b; i++) {
      const c = text[i];
      if (c === "(" || c === "[") depth++;
      else if (c === ")" || c === "]") depth--;
      else if (
        depth === 0 &&
        c === "i" &&
        text[i + 1] === "f" &&
        isWs(text[i - 1]) &&
        (i + 2 >= b || isWs(text[i + 2]) || text[i + 2] === "(")
      ) {
        let j = i - 1;
        while (j >= a && isWs(text[j])) j--;
        // after an operator `if` is a variable name, not the keyword
        if (j >= a && !"+-*/^(,=|>".includes(text[j] as string)) return i;
      }
    }
    return -1;
  };

  /** Checks that the pattern variables of `node` are all in `allowed`. */
  const closed = (node: SymNode, allowed: ReadonlySet<string>, from: number, to: number): void => {
    for (const v of sortedNames(patternVars(node))) {
      if (!allowed.has(v)) {
        const at = text.indexOf(v, from);
        throw fail(
          `the pattern variable ${v} does not occur in the left side`,
          at >= 0 && at < to ? at : from,
          {
            reason: "unbound",
            name: v,
          },
        );
      }
    }
  };

  // ---- a condition ----

  const condition = (a: number, b: number): Cond => {
    let i = a;
    const ws = (): void => {
      while (i < b && isWs(text[i])) i++;
    };
    const bad = (message: string): ForgeError => fail(message, i, { reason: "condition" });
    const kw = (w: string): boolean => {
      if (text.startsWith(w, i) && i + w.length <= b && !isIdent(text[i + w.length])) {
        i += w.length;
        return true;
      }
      return false;
    };
    const deep = (d: number): void => {
      if (d > MAX_COND_DEPTH)
        throw limit("levels in a condition", MAX_COND_DEPTH, d, { offset: i, line: lineNo });
    };
    const flat = (op: "and" | "or", parts: Cond[]): Cond => {
      if (parts.length === 1) return parts[0] as Cond;
      const args: Cond[] = [];
      for (const p of parts) {
        if (p.c === op) args.push(...p.args);
        else args.push(p);
      }
      return { c: op, args };
    };
    const orC = (d: number): Cond => {
      const parts = [andC(d)];
      for (;;) {
        ws();
        if (kw("or")) parts.push(andC(d));
        else break;
      }
      return flat("or", parts);
    };
    const andC = (d: number): Cond => {
      const parts = [notC(d)];
      for (;;) {
        ws();
        if (kw("and")) parts.push(notC(d));
        else break;
      }
      return flat("and", parts);
    };
    const notC = (d: number): Cond => {
      ws();
      deep(d);
      if (kw("not")) return { c: "not", arg: notC(d + 1) };
      if (text[i] === "(" && i < b) {
        i++;
        const c = orC(d + 1);
        ws();
        if (text[i] !== ")" || i >= b) throw bad("a closing ) is expected");
        i++;
        return c;
      }
      return pred();
    };
    const pred = (): Cond => {
      const start = i;
      const m = /[a-z]+\??/y;
      m.lastIndex = i;
      const r = m.exec(text);
      if (r === null || i + r[0].length > b) throw bad("a predicate is expected");
      const name = r[0];
      if (!Object.hasOwn(PRED_ARITY, name)) {
        throw fail(`'${name}' is not a predicate`, start, { reason: "predicate", name });
      }
      i += name.length;
      ws();
      if (text[i] !== "(" || i >= b) throw bad(`( is expected after ${name}`);
      // the operands: split at commas of depth 1, up to the matching )
      const open = i;
      let depth = 0;
      const cuts: number[] = [open + 1];
      let close = -1;
      for (let k = open; k < b; k++) {
        const c = text[k];
        if (c === "(" || c === "[") depth++;
        else if (c === ")" || c === "]") {
          depth--;
          if (depth === 0) {
            close = k;
            break;
          }
        } else if (c === "," && depth === 1) cuts.push(k + 1);
      }
      if (close < 0) throw fail("a closing ) is expected", b, { reason: "condition" });
      const args: SymNode[] = [];
      cuts.forEach((from, n) => {
        const to = n + 1 < cuts.length ? (cuts[n + 1] as number) - 1 : close;
        args.push(expr(from, to).node);
      });
      const arity = PRED_ARITY[name as PredName];
      if (args.length !== arity) {
        throw fail(
          `${name} takes ${arity} operand${arity === 1 ? "" : "s"}, got ${args.length}`,
          start,
          {
            reason: "arity",
            name,
          },
        );
      }
      if (name === "free" && (args[1] as SymNode).t !== "var") {
        throw fail("the second operand of free is a variable", cuts[1] as number, {
          reason: "free",
        });
      }
      i = close + 1;
      return { c: "pred", name: name as PredName, args };
    };
    ws();
    if (i >= b) throw bad("a condition is expected");
    const c = orC(0);
    ws();
    if (i < b) throw bad("unexpected text after the condition");
    return c;
  };

  // ---- the lines ----

  const header = (a: number, b: number): void => {
    const close = text.indexOf("]", a);
    if (close < 0 || close >= b) throw fail("a section header ends with ]", b);
    let na = a + 1;
    let nb = close;
    while (na < nb && isWs(text[na])) na++;
    while (nb > na && isWs(text[nb - 1])) nb--;
    const name = text.slice(na, nb);
    if (name === "" || !NAME_RE.test(name))
      throw fail("a section name is expected", na, { reason: "name" });
    const len = nameLength(name);
    if (len > MAX_NAME)
      throw limit("code points in a name", MAX_NAME, len, { offset: na, line: lineNo });
    for (let k = close + 1; k < b; k++) {
      if (!isWs(text[k])) throw fail("unexpected text after the section header", k);
    }
    if (!sections.has(name)) {
      if (sections.size + 1 > MAX_SECTIONS) {
        throw limit("sections", MAX_SECTIONS, sections.size + 1, { offset: a, line: lineNo });
      }
      sections.set(name, []);
    }
    current = name;
  };

  const rule = (a: number, b: number): void => {
    const arrow = findArrow(a, b);
    if (arrow < 0) throw fail("a rule is lhs -> rhs", a, { reason: "arrow" });
    const kwAt = findIf(arrow + 2, b);
    const rhsEnd = kwAt < 0 ? b : kwAt;
    const lhs = expr(a, arrow);
    const rhs = expr(arrow + 2, rhsEnd);
    const vars = patternVars(lhs.node);
    if (vars.size > MAX_PATTERN_VARS) {
      throw limit("pattern variables", MAX_PATTERN_VARS, vars.size, { offset: a, line: lineNo });
    }
    closed(rhs.node, vars, rhs.at, rhsEnd);
    let cond: Cond | null = null;
    if (kwAt >= 0) {
      cond = condition(kwAt + 2, b);
      for (const o of condOperands(cond)) closed(o, vars, kwAt, b);
    }
    (sections.get(current as string) as SymlibEntry[]).push(
      ruleEntry(ops, lhs.node, rhs.node, cond),
    );
  };

  const definition = (a: number, b: number): void => {
    const m = /fn\s+([\p{L}_][\p{L}\p{N}_]*)\s*\(/uy;
    m.lastIndex = a;
    const r = m.exec(text);
    if (r === null || a + r[0].length > b)
      throw fail("a function is fn name(?a, ?b) = body", a, { reason: "fn" });
    const name = r[1] as string;
    const nameAt = a + r[0].indexOf(name);
    const len = nameLength(name);
    if (len > MAX_NAME)
      throw limit("code points in a name", MAX_NAME, len, { offset: nameAt, line: lineNo });
    if (
      (CONST_NAMES as readonly string[]).includes(name) ||
      (UNEVALUATED_FNS as readonly string[]).includes(name)
    ) {
      throw fail(`'${name}' is reserved and cannot be defined`, nameAt, {
        reason: "reserved",
        name,
      });
    }
    const open = a + r[0].length - 1;
    const close = text.indexOf(")", open);
    if (close < 0 || close >= b)
      throw fail("a closing ) is expected after the parameters", b, { reason: "fn" });
    const params: string[] = [];
    let from = open + 1;
    if (text.slice(open + 1, close).trim() !== "") {
      for (;;) {
        let to = text.indexOf(",", from);
        if (to < 0 || to > close) to = close;
        let pa = from;
        let pb = to;
        while (pa < pb && isWs(text[pa])) pa++;
        while (pb > pa && isWs(text[pb - 1])) pb--;
        const p = text.slice(pa, pb);
        if (!PATTERN_NAME_RE.test(p))
          throw fail("a parameter is a pattern variable such as ?x", pa, { reason: "param" });
        const pl = nameLength(p);
        if (pl > MAX_NAME)
          throw limit("code points in a name", MAX_NAME, pl, { offset: pa, line: lineNo });
        if (params.includes(p))
          throw fail(`the parameter ${p} is repeated`, pa, { reason: "duplicate", name: p });
        params.push(p);
        if (params.length > MAX_PARAMS)
          throw limit("parameters", MAX_PARAMS, params.length, { offset: pa, line: lineNo });
        if (to >= close) break;
        from = to + 1;
      }
    }
    let k = close + 1;
    while (k < b && isWs(text[k])) k++;
    if (text[k] !== "=" || k >= b) throw fail("= and a body are expected", k, { reason: "fn" });
    const body = expr(k + 1, b);
    closed(body.node, new Set(params), body.at, b);
    const entry = fnEntry(ops, name, params, body.node);
    const old = fnSeen.get(name);
    if (old !== undefined) {
      if (old !== entry.text) {
        throw fail(`'${name}' is defined twice with different definitions`, nameAt, {
          reason: "conflict",
          name,
        });
      }
      return;
    }
    fnSeen.set(name, entry.text);
    (sections.get(current as string) as SymlibEntry[]).push(entry);
  };

  let lineStart = 0;
  while (lineStart <= text.length) {
    let lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd < 0) lineEnd = text.length;
    let end = lineEnd;
    if (end > lineStart && text[end - 1] === "\r") end--;
    lineNo++;
    if (end - lineStart > MAX_LINE) {
      throw limit("code units in a line", MAX_LINE, end - lineStart, {
        offset: lineStart,
        line: lineNo,
      });
    }
    const hash = text.indexOf("#", lineStart);
    let b = hash >= 0 && hash < end ? hash : end;
    let a = lineStart;
    while (a < b && isWs(text[a])) a++;
    while (b > a && isWs(text[b - 1])) b--;
    if (a < b) {
      if (text[a] === "[") header(a, b);
      else {
        if (current === null) throw fail("an entry follows a section header such as [simplify]", a);
        entries++;
        if (entries > MAX_ENTRIES)
          throw limit("entries", MAX_ENTRIES, entries, { offset: a, line: lineNo });
        const isFn = /^fn\s/.test(text.slice(a, a + 3));
        if (current === "fn" && !isFn)
          throw fail("only fn entries stand in the section fn", a, { reason: "section" });
        if (current !== "fn" && isFn)
          throw fail("an fn entry stands in the section [fn]", a, { reason: "section" });
        if (isFn) definition(a, b);
        else rule(a, b);
      }
    }
    lineStart = lineEnd + 1;
  }
  return buildPayload(sections);
}
