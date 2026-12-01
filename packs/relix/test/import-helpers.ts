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
 * What the import tests share: the normal form of RELIX.md section 9.2 ("the round trip, made precise") and the round trip
 * itself. `normalise` writes a recipe's relational steps in the form that import writes: every binary step piped on the
 * left (the mirror of a right-piped step has its two sides swapped back), every parameter that equals its default left out,
 * parameters in one order, numbers and text compared as text. A parameter that holds a Relix clause is compared with its
 * quotes, spaces and dashes of a table's rule removed, because the engine prints a clause in its own form: the exact text is
 * held by the second pass of `roundTrip`, which must be a fixed point.
 */
import { OPERATORS } from "../src/operators.generated.js";
import type { OperatorParamSpec, OperatorSpec } from "../src/operators.generated.js";
import { analyseScript, buildScript } from "../src/import/index.js";
import type { DecomposeFn } from "../src/import/index.js";
import { viewAsRelix } from "../src/view/index.js";
import type { ViewRecipe } from "../src/view/index.js";

type Step = Record<string, unknown>;
type Lane = { steps?: Step[] } | undefined;

const BY_OP: ReadonlyMap<string, OperatorSpec> = new Map(
  OPERATORS.map((o) => [`relix:${o.word}`, o]),
);

const isTextOptional = (p: OperatorParamSpec): boolean =>
  p.optional === true && p.default === undefined;

/** A parameter value as text, or null when it is left out. */
function paramText(p: OperatorParamSpec, v: unknown): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (isTextOptional(p) && s === "") return null;
  if (p.default !== undefined && s === String(p.default)) return null;
  if (p.type === "bool" && s === "false") return null;
  return s;
}

/** A clause without what the engine's printer may change: quotes, runs of spaces, the dashes of a table's rule. */
export const loose = (s: string): string =>
  s.replace(/'/g, '"').replace(/-+/g, "-").replace(/\s+/g, "");

function normaliseParams(op: string, params: Record<string, unknown> | undefined): Step {
  const spec = BY_OP.get(op);
  const out: Step = {};
  if (op === "relix:input") {
    const p = params ?? {};
    out["tab"] = String(p["tab"] ?? "");
    if (p["format"] !== undefined && p["format"] !== "csv") out["format"] = String(p["format"]);
    if (p["header"] === false) out["header"] = false;
    return out;
  }
  if (op === "relix:inline") return { table: loose(String(params?.["table"] ?? "")) };
  if (op === "relix:generate") {
    const p = params ?? {};
    const g = String(p["generator"] ?? "Range");
    return g === "Range"
      ? {
          generator: g,
          lo: String(p["lo"]),
          hi: String(p["hi"]),
          ...(String(p["step"] ?? "1") === "1" ? {} : { step: String(p["step"]) }),
        }
      : { generator: g };
  }
  if (spec === undefined) return { ...(params ?? {}) };
  for (const p of [...spec.params].sort((a, b) => a.name.localeCompare(b.name))) {
    const t = paramText(p, params?.[p.name]);
    if (t === null) continue;
    out[p.name] = p.type === "expr" ? loose(t) : t;
  }
  return out;
}

/** The steps of a list in the form import writes. */
export function normalise(steps: readonly Step[]): Step[] {
  let acc: Step[] = [];
  for (const s of steps) {
    if (s["kind"] !== "op") throw new Error(`not a relix step: ${String(s["kind"])}`);
    const op = String(s["op"]);
    const params = normaliseParams(op, s["params"] as Record<string, unknown> | undefined);
    const spec = BY_OP.get(op);
    if (spec === undefined || spec.arity === "unary") {
      acc = [...acc, { op, params }];
      continue;
    }
    const pair =
      spec.arity === "binary" ? (["left", "right"] as const) : (["base", "step"] as const);
    const pipe = (s["pipe"] as string | undefined) ?? pair[0];
    const own = (name: string): Step[] => normalise(((s[name] as Lane)?.steps ?? []) as Step[]);
    if (pipe === pair[0]) {
      acc = [...acc, { op, params, pipe, [pair[1]]: own(pair[1]) }];
    } else {
      // The data above feeds the second slot: the first slot's lane becomes the main line, and what was above its lane.
      acc = [...own(pair[0]), { op, params, pipe: pair[0], [pair[1]]: acc }];
    }
  }
  return acc;
}

export interface RoundTrip {
  readonly text: string;
  readonly imported: Step[];
  readonly expected: Step[];
  readonly actual: Step[];
}

/** View, then import: the recipe's `steps` come back as import writes them. */
export async function roundTrip(
  steps: readonly Step[],
  decompose: DecomposeFn,
  options: Parameters<typeof viewAsRelix>[1] = {},
): Promise<RoundTrip> {
  const v = await viewAsRelix({ steps } as unknown as ViewRecipe, options);
  if (!v.ok) throw new Error(v.message);
  const a = analyseScript(v.text, decompose);
  if (!a.ok) throw new Error(`analyse: ${a.message}`);
  if (a.refused.length > 0) throw new Error(`refused: ${JSON.stringify(a.refused)}`);
  const q = a.queries.at(-1);
  if (q === undefined) throw new Error("no query");
  if (q.blocked.length > 0) throw new Error(`blocked: ${JSON.stringify(q.blocked)}`);
  const b = buildScript({ request: "build", text: v.text, query: q.id, bindings: {} }, decompose);
  if (!b.ok) throw new Error(`build: ${b.message}`);
  const imported = b.steps as Step[];
  return { text: v.text, imported, expected: normalise(steps), actual: normalise(imported) };
}
