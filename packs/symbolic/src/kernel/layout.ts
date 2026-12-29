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
 * The 2-D text layout of an expression (`sym:layout`, MATH.md sections 6.3 and 9): a canonical tree as lines of monospace
 * text. No DOM, no clock; deterministic (the same tree and width give the same lines). Walkers are iterative with an
 * explicit task stack, as the rest of the kernel (types.ts conventions).
 *
 * The rules:
 *  - a product with negative-exponent factors (and a fraction coefficient) is a fraction: the other factors stacked over
 *    the flipped ones, with a bar `─` two columns wider than the wider part, parts centred (`x*y^-1` is `x` over `y`);
 *  - a `pow` raises its exponent one line above the base, to the right of it; an exponent of one half, and the function
 *    `sqrt`, are a radical: `√` at the foot of the content and a bar `─` over it; a negative exponent is a fraction;
 *  - factors of a product are joined by `·`, terms of a sum by ` + ` and ` - ` (a term with a negative coefficient is a
 *    subtraction), an equation by ` = `; sums and equations are the only things that are wrapped (below);
 *  - parentheses grow with their content: one line `( )`, taller content `/ | \` and `\ | /` (ASCII, font-safe);
 *    `abs` is a pair of bars as tall as its content; other calls are `name(a, b)` with the same parentheses;
 *  - `pi` is written `π`; every other leaf is the text of the printer (a quantity `2[m]`, a float with its point);
 *  - everything is on a baseline: a fraction's bar, a base's own line, the text line of a call.
 *
 * Width (8 to 512, else `E_RANGE`): no line is longer than `width` UTF-16 units. A top-level sum or equation that is
 * wider is wrapped between its terms: each continuation row begins with its operator (`+ `, `- `, `= `); a row of tall
 * terms is separated from the next by a blank line. A single term, or a non-sum, that is still wider is cut: each of its
 * lines keeps `width - 1` units and ends in `…`. At most `MAX_LINES` lines are returned; the last is `…` when more
 * would have followed. Leading and trailing blank lines are dropped and each line is right-trimmed.
 *
 * Budget: one unit per node visited and per box built (its height), and a limit of `MAX_CELLS` cells over all boxes
 * built (`E_LIMIT_VALUE`, what `layout cells`), so a deep tree of fractions cannot make a huge picture.
 */
import { ForgeError } from "@forge/lang";
import { comparisonText } from "./print.js";
import type { NumOps } from "./canon.js";
import { MAX_LAYOUT_WIDTH, MIN_LAYOUT_WIDTH } from "./types.js";
import type { SymNode } from "./types.js";

/** The most lines returned. */
export const MAX_LINES = 2_000;
/** The most cells (width times height, summed over every box built) one layout may make. */
export const MAX_CELLS = 16_000_000;

/** A rectangle of text: `lines` all `w` wide, `b` the index of the baseline line. */
interface Box {
  readonly lines: readonly string[];
  readonly w: number;
  readonly b: number;
}

/** What to draw: a tree node (with how), or a literal text. */
interface Item {
  readonly n?: SymNode;
  readonly text?: string;
  /** Draw a product without its negative coefficient (the term follows a ` - `). */
  readonly abs?: boolean;
  /** Draw a power with the magnitude of its (negative) exponent: a factor of a denominator. */
  readonly flip?: boolean;
  /** Wrap the drawn box in parentheses. */
  readonly paren?: boolean;
}

type Task =
  | { readonly k: "item"; readonly it: Item }
  /** Joins boxes (popped, in order, one for each `null`) left to right with the literal pieces between. */
  | { readonly k: "seq"; readonly parts: readonly (string | null)[] }
  | { readonly k: "frac"; readonly nn: number; readonly nd: number }
  | { readonly k: "pow" }
  | { readonly k: "sqrt" }
  | { readonly k: "abs" }
  | { readonly k: "call"; readonly name: string; readonly argc: number }
  | { readonly k: "paren" };

const spaces = (n: number): string => " ".repeat(n);
const textBox = (s: string): Box => ({ lines: [s], w: s.length, b: 0 });

/** The text of a name: `pi` is written as the letter. */
const nameText = (name: string): string => (name === "pi" ? "π" : name);

function tooBig(cells: number): ForgeError {
  return new ForgeError({
    code: "E_LIMIT_VALUE",
    message: `the layout of this expression is over the limit of ${MAX_CELLS} cells`,
    detail: { limit: MAX_CELLS, value: cells, what: "layout cells" },
  });
}

/** `width` as an integer in range, else `E_RANGE`. */
export function checkWidth(width: number | bigint): number {
  if (
    typeof width === "bigint" ||
    !Number.isInteger(width) ||
    width < MIN_LAYOUT_WIDTH ||
    width > MAX_LAYOUT_WIDTH
  ) {
    throw new ForgeError({
      code: "E_RANGE",
      message: `sym:layout: the width ${String(width)} is outside ${MIN_LAYOUT_WIDTH} to ${MAX_LAYOUT_WIDTH}`,
      detail: {
        reason: "width",
        min: MIN_LAYOUT_WIDTH,
        max: MAX_LAYOUT_WIDTH,
        value: String(width),
      },
    });
  }
  return width;
}

/** Cuts a line to `width` units, ending in `…` when it was longer (never splits a surrogate pair). */
export function cutLine(line: string, width: number): string {
  if (line.length <= width) return line;
  let end = width - 1;
  const c = line.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end -= 1;
  return `${line.slice(0, end)}…`;
}

const RAT = /^(\d+)\/(\d+)$/;

/**
 * The lines of the layout of `root`, at most `width` units wide. `charge` receives the work in batches (it may throw to
 * stop the run).
 */
export function layoutLines(
  ops: NumOps,
  root: SymNode,
  widthIn: number | bigint,
  charge: (n: number) => void = () => undefined,
): string[] {
  const width = checkWidth(widthIn);
  let pending = 0;
  let cells = 0;
  const work = (n: number): void => {
    pending += n;
    if (pending >= 256) {
      charge(pending);
      pending = 0;
    }
  };
  const made = (box: Box): Box => {
    cells += box.w * box.lines.length;
    if (cells > MAX_CELLS) throw tooBig(cells);
    work(box.lines.length);
    return box;
  };

  // --- box constructors ---------------------------------------------------------------------------------------------
  const hjoin = (parts: readonly Box[]): Box => {
    let top = 0;
    let bottom = 0;
    let w = 0;
    for (const p of parts) {
      top = Math.max(top, p.b);
      bottom = Math.max(bottom, p.lines.length - p.b);
      w += p.w;
    }
    const lines: string[] = [];
    for (let r = 0; r < top + bottom; r++) {
      let s = "";
      for (const p of parts) {
        const i = r - (top - p.b);
        s += i >= 0 && i < p.lines.length ? (p.lines[i] as string) : spaces(p.w);
      }
      lines.push(s);
    }
    return made({ lines, w, b: top });
  };

  /** Parentheses as tall as the box. */
  const parens = (box: Box): Box => {
    const h = box.lines.length;
    const side = (one: string, top: string, mid: string, bottom: string): Box => ({
      lines:
        h === 1
          ? [one]
          : Array.from({ length: h }, (_, i) => (i === 0 ? top : i === h - 1 ? bottom : mid)),
      w: 1,
      b: box.b,
    });
    return hjoin([side("(", "/", "|", "\\"), box, side(")", "\\", "|", "/")]);
  };

  const bars = (box: Box): Box => {
    const bar: Box = { lines: Array.from({ length: box.lines.length }, () => "|"), w: 1, b: box.b };
    return hjoin([bar, box, bar]);
  };

  const centre = (s: string, w: number): string => {
    const left = Math.floor((w - s.length) / 2);
    return spaces(left) + s + spaces(w - s.length - left);
  };

  const frac = (num: Box, den: Box): Box => {
    const w = Math.max(num.w, den.w) + 2;
    const lines = [
      ...num.lines.map((l) => centre(l, w)),
      "─".repeat(w),
      ...den.lines.map((l) => centre(l, w)),
    ];
    return made({ lines, w, b: num.lines.length });
  };

  const radical = (c: Box): Box => {
    const h = c.lines.length;
    const lines = [
      ` ${"─".repeat(c.w)}`,
      ...c.lines.map((l, i) => `${i === h - 1 ? "√" : "│"}${l}`),
    ];
    return made({ lines, w: c.w + 1, b: c.b + 1 });
  };

  const raise = (base: Box, exp: Box): Box => {
    const lines = [
      ...exp.lines.map((l) => spaces(base.w) + l),
      ...base.lines.map((l) => l + spaces(exp.w)),
    ];
    return made({ lines, w: base.w + exp.w, b: exp.lines.length + base.b });
  };

  // --- reading the tree ----------------------------------------------------------------------------------------------
  const isNeg = (v: Parameters<NumOps["isNumber"]>[0]): boolean =>
    ops.isNumber(v) && ops.isNegative(v);
  /** The exponent of a power when it is a negative number. */
  const negExp = (n: SymNode): boolean =>
    n.t === "pow" && n.args[1].t === "val" && isNeg(n.args[1].v);
  const negTerm = (n: SymNode): boolean => {
    const f = n.t === "mul" ? n.args[0] : undefined;
    return f !== undefined && f.t === "val" && isNeg(f.v);
  };
  const isRatText = (t: string): boolean => RAT.test(t);

  /** Whether the node is drawn as `a < b`. */
  const isComparison = (n: SymNode): boolean =>
    n.t === "fn" && n.args.length === 2 && comparisonText(n.name) !== undefined;

  /** Whether a node needs parentheses as the base of a power. */
  const needsBaseParen = (n: SymNode): boolean => {
    switch (n.t) {
      case "add":
      case "mul":
      case "pow":
      case "eq":
        return true;
      case "fn":
        return isComparison(n);
      case "val":
        return (
          isNeg(n.v) || (n.v.tag === "ext" && n.v.kind === "rat") || ops.text(n.v).startsWith("-")
        );
      default:
        return false;
    }
  };

  /** Whether the node, as a factor beside others, needs parentheses. */
  const needsFactorParen = (n: SymNode): boolean =>
    n.t === "add" || n.t === "eq" || isComparison(n);

  /** The exponent magnitude text of a power drawn with `flip`, else the text of the exponent value. */
  const expValue = (n: SymNode & { t: "pow" }, flip: boolean): { node: SymNode; text?: string } => {
    const e = n.args[1];
    if (flip && e.t === "val") return { node: e, text: ops.text(ops.negate(e.v)) };
    return { node: e };
  };

  // --- the task machine ----------------------------------------------------------------------------------------------
  const run = (items: readonly Item[]): Box[] => {
    const stack: Task[] = [];
    for (let i = items.length - 1; i >= 0; i--) stack.push({ k: "item", it: items[i] as Item });
    const out: Box[] = [];
    const take = (n: number): Box[] => out.splice(out.length - n, n);
    const pushItems = (list: readonly Item[]): void => {
      for (let i = list.length - 1; i >= 0; i--) stack.push({ k: "item", it: list[i] as Item });
    };
    /** Draws a fraction: the numerator and denominator items, an optional leading minus. */
    const fraction = (minus: boolean, num: readonly Item[], den: readonly Item[]): void => {
      if (minus) stack.push({ k: "seq", parts: ["-", null] });
      stack.push({ k: "frac", nn: num.length, nd: den.length });
      pushItems([...num, ...den]);
    };

    while (stack.length > 0) {
      const t = stack.pop() as Task;
      switch (t.k) {
        case "seq": {
          const boxes = take(t.parts.filter((p) => p === null).length);
          let bi = 0;
          out.push(hjoin(t.parts.map((p) => (p === null ? (boxes[bi++] as Box) : textBox(p)))));
          break;
        }
        case "paren":
          out.push(parens(take(1)[0] as Box));
          break;
        case "abs":
          out.push(bars(take(1)[0] as Box));
          break;
        case "sqrt":
          out.push(radical(take(1)[0] as Box));
          break;
        case "pow": {
          const [base, exp] = take(2) as [Box, Box];
          out.push(raise(base, exp));
          break;
        }
        case "call": {
          const args = take(t.argc);
          const parts: Box[] = [];
          args.forEach((a, i) => {
            if (i > 0) parts.push(textBox(", "));
            parts.push(a);
          });
          out.push(
            hjoin([textBox(t.name), parens(hjoin(parts.length === 0 ? [textBox("")] : parts))]),
          );
          break;
        }
        case "frac": {
          const boxes = take(t.nn + t.nd);
          const side = (bs: Box[]): Box => {
            if (bs.length === 0) return textBox("1");
            const parts: Box[] = [];
            bs.forEach((b, i) => {
              if (i > 0) parts.push(textBox("·"));
              parts.push(b);
            });
            return hjoin(parts);
          };
          out.push(frac(side(boxes.slice(0, t.nn)), side(boxes.slice(t.nn))));
          break;
        }
        case "item": {
          work(1);
          let it = t.it;
          if (it.paren === true) {
            stack.push({ k: "paren" });
            it = { ...it, paren: false };
          }
          if (it.text !== undefined) {
            out.push(textBox(it.text));
            break;
          }
          const n = it.n as SymNode;
          switch (n.t) {
            case "var":
            case "const":
              out.push(textBox(nameText(n.name)));
              break;
            case "val": {
              const neg = isNeg(n.v);
              const mag = neg ? ops.text(ops.negate(n.v)) : ops.text(n.v);
              if (isRatText(mag) && n.v.tag === "ext" && n.v.kind === "rat") {
                const [a, d] = mag.split("/") as [string, string];
                fraction(neg && it.abs !== true, [{ text: a }], [{ text: d }]);
              } else if (neg && it.abs === true) out.push(textBox(mag));
              else out.push(textBox(ops.text(n.v)));
              break;
            }
            case "add": {
              const parts: (string | null)[] = [null];
              const item = (a: SymNode): Item =>
                isComparison(a) ? { n: a, paren: true } : { n: a };
              const list: Item[] = [item(n.args[0] as SymNode)];
              for (let i = 1; i < n.args.length; i++) {
                const a = n.args[i] as SymNode;
                const neg = negTerm(a);
                parts.push(neg ? " - " : " + ", null);
                list.push(neg ? { n: a, abs: true } : item(a));
              }
              stack.push({ k: "seq", parts });
              pushItems(list);
              break;
            }
            case "eq":
              stack.push({ k: "seq", parts: [null, " = ", null] });
              pushItems([{ n: n.args[0] }, { n: n.args[1] }]);
              break;
            case "lambda":
              stack.push({ k: "seq", parts: [`(${n.params.join(",")})->`, null] });
              pushItems([{ n: n.body }]);
              break;
            case "fn": {
              if (n.name === "sqrt" && n.args.length === 1) {
                stack.push({ k: "sqrt" });
                pushItems([{ n: n.args[0] as SymNode }]);
              } else if (n.name === "abs" && n.args.length === 1) {
                stack.push({ k: "abs" });
                pushItems([{ n: n.args[0] as SymNode }]);
              } else if (isComparison(n)) {
                stack.push({
                  k: "seq",
                  parts: [null, ` ${comparisonText(n.name) as string} `, null],
                });
                pushItems(n.args.map((a) => (isComparison(a) ? { n: a, paren: true } : { n: a })));
              } else {
                stack.push({ k: "call", name: n.name, argc: n.args.length });
                pushItems(n.args.map((a) => ({ n: a })));
              }
              break;
            }
            case "pow": {
              if (negExp(n) && it.flip !== true) {
                fraction(false, [], [factorOfDen(n)]);
                break;
              }
              const flip = it.flip === true;
              const { node: e, text: etext } = expValue(n, flip);
              const base = n.args[0];
              const half = e.t === "val" && (etext ?? ops.text(e.v)) === "1/2";
              if (half) {
                stack.push({ k: "sqrt" });
                pushItems([{ n: base }]);
                break;
              }
              stack.push({ k: "pow" });
              pushItems([
                needsBaseParen(base) ? { n: base, paren: true } : { n: base },
                etext !== undefined ? { text: etext } : { n: e },
              ]);
              break;
            }
            case "mul": {
              mulItem(n, it.abs === true);
              break;
            }
          }
          break;
        }
      }
    }
    return out;

    /** The denominator item of a power with a negative exponent: its base when the exponent is -1. */
    function factorOfDen(p: SymNode & { t: "pow" }): Item {
      const e = p.args[1];
      if (e.t === "val" && ops.text(ops.negate(e.v)) === "1") return { n: p.args[0] };
      return { n: p, flip: true };
    }

    function mulItem(n: SymNode & { t: "mul" }, abs: boolean): void {
      const first = n.args[0] as SymNode;
      let neg = false;
      let start = 0;
      const num: Item[] = [];
      const den: Item[] = [];
      let coefficient: string | null = null;
      if (first.t === "val" && ops.isNumber(first.v)) {
        start = 1;
        neg = isNeg(first.v);
        coefficient = ops.text(neg ? ops.negate(first.v) : first.v);
      }
      const rest: SymNode[] = n.args.slice(start);
      const minus = neg && !abs;
      if (coefficient !== null && coefficient !== "1") {
        const r = RAT.exec(coefficient);
        if (r !== null && first.t === "val" && first.v.tag === "ext") {
          if (r[1] !== "1") num.push({ text: r[1] as string });
          den.push({ text: r[2] as string });
        } else num.push({ text: coefficient });
      }
      for (const f of rest) {
        if (negExp(f)) den.push(factorOfDen(f as SymNode & { t: "pow" }));
        else num.push({ n: f });
      }
      if (den.length === 0) {
        // a plain product
        const list: Item[] = num.map((x) =>
          x.n !== undefined && needsFactorParen(x.n) && (num.length > 1 || neg)
            ? { ...x, paren: true }
            : x,
        );
        const parts: (string | null)[] = minus ? ["-"] : [];
        list.forEach((_, i) => {
          if (i > 0) parts.push("·");
          parts.push(null);
        });
        if (list.length === 0) {
          // the coefficient was 1 or -1 and nothing else: not a canonical product, draw the number
          out.push(textBox(minus ? "-1" : "1"));
          return;
        }
        stack.push({ k: "seq", parts });
        pushItems(list);
        return;
      }
      const wrap = (xs: Item[]): Item[] =>
        xs.map((x) =>
          x.n !== undefined && xs.length > 1 && needsFactorParen(x.n) ? { ...x, paren: true } : x,
        );
      fraction(minus, wrap(num), wrap(den));
    }
  };

  // --- the root, wrapped or cut --------------------------------------------------------------------------------------
  const finish = (lines: readonly string[]): string[] => {
    const trimmed = lines.map((l) => l.replace(/\s+$/, ""));
    let a = 0;
    let z = trimmed.length;
    while (a < z && trimmed[a] === "") a++;
    while (z > a && trimmed[z - 1] === "") z--;
    let result = trimmed.slice(a, z);
    if (result.length === 0) result = [""];
    if (result.length > MAX_LINES) result = [...result.slice(0, MAX_LINES - 1), "…"];
    work(result.length);
    charge(pending);
    pending = 0;
    return result;
  };
  const cutBox = (box: Box): string[] =>
    box.lines.map((l) => cutLine(l.replace(/\s+$/, ""), width));

  const whole = run([{ n: root }])[0] as Box;
  if (whole.w <= width) return finish(whole.lines);
  if (root.t !== "add" && root.t !== "eq") return finish(cutBox(whole));

  // pieces: a lead (the operator before it) and the item
  interface Piece {
    readonly lead: string;
    readonly it: Item;
  }
  const pieces: Piece[] = [];
  const addTerms = (n: SymNode, firstLead: string): void => {
    if (n.t !== "add") {
      pieces.push({ lead: firstLead, it: { n } });
      return;
    }
    n.args.forEach((a, i) => {
      if (i === 0) pieces.push({ lead: firstLead, it: { n: a } });
      else if (negTerm(a)) pieces.push({ lead: " - ", it: { n: a, abs: true } });
      else pieces.push({ lead: " + ", it: { n: a } });
    });
  };
  if (root.t === "add") addTerms(root, "");
  else {
    addTerms(root.args[0], "");
    addTerms(root.args[1], " = ");
  }
  const boxes = run(pieces.map((p) => p.it));
  const rows: Box[] = [];
  let cur: Box[] = [];
  let curW = 0;
  const flush = (): void => {
    if (cur.length > 0) rows.push(hjoin(cur));
    cur = [];
    curW = 0;
  };
  pieces.forEach((p, i) => {
    const box = boxes[i] as Box;
    let lead = p.lead;
    if (cur.length > 0 && curW + lead.length + box.w > width) flush();
    if (cur.length === 0) lead = lead.replace(/^\s+/, "");
    if (lead !== "") cur.push(textBox(lead));
    cur.push(box);
    curW += lead.length + box.w;
  });
  flush();
  const lines: string[] = [];
  rows.forEach((r, i) => {
    if (i > 0 && (r.lines.length > 1 || (rows[i - 1] as Box).lines.length > 1)) lines.push("");
    for (const l of r.lines) lines.push(cutLine(l.replace(/\s+$/, ""), width));
  });
  return finish(lines);
}
