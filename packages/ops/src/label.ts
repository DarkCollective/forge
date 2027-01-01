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
 * The `label` ext kind: a value with a name to show, as `→TAG` gives one on an HP 48. The name is for the reader alone:
 * arithmetic and words that take a typed value see the value, through the methods below and `ExtKind.plain`.
 */
import { ext, extText, repr, equals, registerExtKind, reprShort, sizeOf } from "@forge/lang";
import type { ExtKind, ExtMethods, ExtVerbs, GenericWord, Value } from "@forge/lang";

export interface Labelled {
  readonly name: string;
  readonly value: Value;
}

export const LABEL_KIND = "label";
export const MAX_LABEL_CHARS = 64;

/** What is wrong with a text as a label, or null. */
export function labelProblem(name: string): string | null {
  if (name.trim() === "") return "a label needs a text";
  if ([...name].length > MAX_LABEL_CHARS)
    return `a label has at most ${MAX_LABEL_CHARS} characters`;
  return /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(name)
    ? "a label is one line of plain text"
    : null;
}

/** The value without its label, if it has one. */
export const unlabelled = (v: Value): Value =>
  v.tag === "ext" && v.kind === LABEL_KIND ? (v.v as Labelled).value : v;

/** A value with a label, in place of the one it may have. */
export const labelled = (value: Value, name: string): Value =>
  ext(LABEL_KIND, Object.freeze({ name, value: unlabelled(value) }));

const WORDS: readonly GenericWord[] = [
  ...(["+", "-", "*", "/", "pow", "min", "max", "fpow", "atan2", "neg", "abs", "sqrt"] as const),
  ...(["ln", "log2", "log10", "exp", "sin", "cos", "tan", "asin", "acos", "atan"] as const),
  ...(["sinh", "cosh", "tanh", "floor", "ceil", "round", "compare"] as const),
  ...(["len", "nth", "cat", "slice", "rev"] as const),
];
/** The pack verbs that take one number (MATH.md section 4.2). */
const VERBS = [">num", "exact?", "re", "im", "conj", "arg"] as const;

const isNumber = (v: Value): boolean => v.tag === "int" || v.tag === "num";

export const labelKind: ExtKind<Labelled> = {
  kind: LABEL_KIND,
  equals: (a, b) => a.name === b.name && equals(a.value, b.value),
  sizeOf: (p) => 2 * p.name.length + sizeOf(p.value),
  toText(p, max) {
    const { value } = p;
    const room = Math.max(4, max - p.name.length - 2);
    const text = value.tag === "ext" ? extText(value.kind, value.v, room) : shortRepr(value, room);
    return cut(`${p.name}: ${text}`, max);
  },
  plain: (p) => p.value,
  methods: Object.fromEntries(
    WORDS.map((word) => [word, (args, ctx) => ctx.generic(word, args.map(unlabelled))]),
  ) as ExtMethods<Labelled>,
  verbs: Object.fromEntries(
    VERBS.map((name) => [
      name,
      (args, ctx) => {
        const plain = args.map(unlabelled);
        // A plain number has no verbs: a pack has its own rules for one, before it asks a kind.
        return plain.some(isNumber) ? undefined : ctx.verb(name, plain);
      },
    ]),
  ) as ExtVerbs,
};

const cut = (text: string, max: number): string =>
  text.length <= max
    ? text
    : `${text.slice(0, Math.max(0, max - 3))}...`.slice(0, Math.max(0, max));

const shortRepr = (v: Value, max: number): string =>
  Number.isFinite(max) && max < 1_000_000 ? reprShort(v, max) : repr(v);

/** Registers the kind: process-wide and idempotent, as `registerTableKind`. */
export function registerLabelKind(): void {
  registerExtKind(labelKind);
}
