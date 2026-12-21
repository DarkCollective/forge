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
 * Helpers for the tower tests (MATH.md sections 5.3 and 11). They run a generic word the way the language does: through a
 * real runtime and `ctx.generic`, so the candidate order, the decline rule, the errors and the step charge are the VM's.
 *
 * - `runGeneric(word, args, options?)` gives the value or the error of one dispatch.
 * - `runTowerTable(table, options?)` checks rows of the reference table, each in both operand orders where it says so,
 *   and returns the rows that disagree.
 * - `kindsRegistered(...)` registers kinds for a test and `describeValue` gives a value's `kind:text` for a comparison.
 */
import { createRuntime, definePrimitive, extText } from "@forge/lang";
import type { ForgeErrorShape, GenericWord, PrimitiveContext, Value } from "@forge/lang";

export type GenericResult =
  | { readonly ok: true; readonly value: Value; readonly steps: number }
  | { readonly ok: false; readonly error: ForgeErrorShape };

/** A pipeline option set for the run (`RunOptions.options`). */
export type TowerOptions = Readonly<Record<string, string | number | boolean>>;

/** Runs `word` on `args` (deepest first) through `ctx.generic` inside a real run. */
export async function runGeneric(
  word: GenericWord,
  args: readonly Value[],
  options?: TowerOptions,
): Promise<GenericResult> {
  let out: Value | undefined;
  const prim = definePrimitive("tower", "go", "( -- )", (ctx: unknown) => {
    out = (ctx as PrimitiveContext).generic(word, args);
  });
  const rt = createRuntime({ primitives: [prim] });
  const r = await rt.run("tower:go", options === undefined ? undefined : { options });
  if (!r.ok) return { ok: false, error: r.error };
  if (out === undefined) throw new Error("runGeneric: the word produced no value");
  return { ok: true, value: out, steps: r.steps };
}

/** `kind:text` for an `ext` value, `int:3` or `num:0.5` otherwise; what a table compares against. */
export function describeValue(v: Value): string {
  if (v.tag === "ext") return `${v.kind}:${extText(v.kind, v.v)}`;
  return `${v.tag}:${String(v.v)}`;
}

/** What a row of the table expects. `error` is an error code, `value` a `describeValue` text. */
export type TowerExpect = { readonly value: string } | { readonly error: string };

export interface TowerRow {
  readonly word: GenericWord;
  readonly a: Value;
  readonly b: Value;
  readonly expect: TowerExpect;
  /** Also run `(b, a)` and expect the same, for a commutative word. Default false. */
  readonly commutes?: boolean;
  readonly options?: TowerOptions;
}

export interface TowerFailure {
  readonly row: number;
  readonly order: "ab" | "ba";
  readonly expected: string;
  readonly actual: string;
}

const expectedText = (e: TowerExpect): string => ("value" in e ? e.value : `error ${e.error}`);

const actualText = (r: GenericResult): string =>
  r.ok ? describeValue(r.value) : `error ${r.error.code}`;

/** Runs every row (and its swapped order when `commutes`) and returns the rows that did not give what they expect. */
export async function runTowerTable(
  rows: readonly TowerRow[],
  options?: TowerOptions,
): Promise<readonly TowerFailure[]> {
  const failures: TowerFailure[] = [];
  for (const [i, row] of rows.entries()) {
    const orders: readonly ("ab" | "ba")[] = row.commutes === true ? ["ab", "ba"] : ["ab"];
    for (const order of orders) {
      const args = order === "ab" ? [row.a, row.b] : [row.b, row.a];
      const r = await runGeneric(row.word, args, row.options ?? options);
      const expected = expectedText(row.expect);
      const actual = actualText(r);
      if (expected !== actual) failures.push({ row: i, order, expected, actual });
    }
  }
  return failures;
}
