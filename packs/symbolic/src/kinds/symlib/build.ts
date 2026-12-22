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
 * Building a `symlib` payload (MATH.md section 7.2) and the canonical text of an entry.
 *
 * The canonical text is the sections sorted by name (code points), each as a `[name]` line and its entries, one per line,
 * joined by line breaks (no trailing one; the empty library is the empty text). An entry is written
 *
 *     lhs -> rhs                          or    lhs -> rhs if cond
 *     fn name(?a, ?b) = body
 *
 * with the expressions as the `sym` printer writes them (no spaces inside an expression). A condition is written
 * `pred(a, b)`, `not c`, `c and d`, `c or d`, with parentheses where `or` stands inside `and`, and `and` or `or` inside
 * `not`; `and` and `or` are flattened, so the text reads back to the same condition. The hash is the SHA-256 of that text.
 *
 * A section with no entry is not kept (the empty section and no section are the same library). The same entry twice in a
 * section is kept once, the first (a rule that comes after an identical one can never be the first to apply), and the same
 * `fn` name defined twice must be defined identically.
 */
import { sha256 } from "@forge/lang";
import { bytesOf, cpCompare } from "../../kernel/canon.js";
import type { NumOps } from "../../kernel/canon.js";
import { printNode } from "../../kernel/print.js";
import { MAX_ENTRIES, MAX_SECTIONS } from "../../kernel/types.js";
import type {
  Cond,
  FnEntry,
  RuleEntry,
  SymNode,
  SymlibEntry,
  SymlibPayload,
  SymlibSection,
} from "../../kernel/types.js";
import { limit, range } from "./errors.js";

/** The text of a condition (see the file comment). */
export function condText(ops: NumOps, cond: Cond): string {
  const go = (c: Cond, ctx: 0 | 1 | 2 | 3): string => {
    switch (c.c) {
      case "pred":
        return `${c.name}(${c.args.map((a) => printNode(ops, a)).join(", ")})`;
      case "not":
        return `not ${go(c.arg, 3)}`;
      case "and": {
        const s = c.args.map((a) => go(a, 2)).join(" and ");
        return ctx === 3 ? `(${s})` : s;
      }
      case "or": {
        const s = c.args.map((a) => go(a, 1)).join(" or ");
        return ctx >= 2 ? `(${s})` : s;
      }
    }
  };
  return go(cond, 0);
}

/** The pattern variables of a condition's operands are collected by the caller; this lists the operand trees. */
export function condOperands(cond: Cond, into: SymNode[] = []): SymNode[] {
  const stack: Cond[] = [cond];
  while (stack.length > 0) {
    const c = stack.pop() as Cond;
    if (c.c === "pred") into.push(...c.args);
    else if (c.c === "not") stack.push(c.arg);
    else stack.push(...c.args);
  }
  return into;
}

export function ruleEntry(ops: NumOps, lhs: SymNode, rhs: SymNode, cond: Cond | null): RuleEntry {
  const text = `${printNode(ops, lhs)} -> ${printNode(ops, rhs)}${
    cond === null ? "" : ` if ${condText(ops, cond)}`
  }`;
  return { kind: "rule", lhs, rhs, cond, text };
}

export function fnEntry(
  ops: NumOps,
  name: string,
  params: readonly string[],
  body: SymNode,
): FnEntry {
  const text = `fn ${name}(${params.join(", ")}) = ${printNode(ops, body)}`;
  return { kind: "fn", name, params, body, text };
}

/** The bytes one entry holds: its text and its trees. */
function entryBytes(e: SymlibEntry): number {
  const text = 2 * e.text.length + 64;
  return e.kind === "fn" ? text + bytesOf(e.body) : text + bytesOf(e.lhs) + bytesOf(e.rhs);
}

/**
 * The payload of a set of sections: entries in order per section (the same entry kept once), the sections sorted by name
 * and empty ones dropped. `E_LIMIT_VALUE` past `MAX_SECTIONS` sections or `MAX_ENTRIES` entries; `E_RANGE` (`conflict`)
 * for one `fn` name with two definitions.
 */
export function buildPayload(
  input: Iterable<readonly [name: string, entries: readonly SymlibEntry[]]>,
): SymlibPayload {
  const sections: SymlibSection[] = [];
  let total = 0;
  for (const [name, entries] of input) {
    const seen = new Map<string, string>(); // key (rule text, or fn name) -> text
    const kept: SymlibEntry[] = [];
    for (const e of entries) {
      const key = e.kind === "fn" ? `fn ${e.name}` : e.text;
      const old = seen.get(key);
      if (old !== undefined) {
        if (old !== e.text) {
          throw range(
            "conflict",
            `the function '${(e as FnEntry).name}' is defined twice, differently`,
            {
              conflict: (e as FnEntry).name,
              section: name,
              symbol: (e as FnEntry).name,
              left: old,
              right: e.text,
            },
          );
        }
        continue;
      }
      seen.set(key, e.text);
      kept.push(e);
    }
    if (kept.length === 0) continue;
    total += kept.length;
    if (total > MAX_ENTRIES) throw limit("entries", MAX_ENTRIES, total);
    sections.push({ name, entries: Object.freeze(kept) });
  }
  if (sections.length > MAX_SECTIONS) throw limit("sections", MAX_SECTIONS, sections.length);
  sections.sort((a, b) => cpCompare(a.name, b.name));
  const lines: string[] = [];
  let bytes = 96;
  for (const s of sections) {
    lines.push(`[${s.name}]`);
    bytes += 2 * s.name.length + 64;
    for (const e of s.entries) {
      lines.push(e.text);
      bytes += entryBytes(e);
    }
  }
  const text = lines.join("\n");
  return Object.freeze({
    sections: Object.freeze(sections),
    text,
    hash: sha256(text),
    entries: total,
    bytes: bytes + 2 * text.length,
  });
}
