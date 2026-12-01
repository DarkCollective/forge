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
 * Import of a `.relix` script (RELIX.md section 9.2). `analyseScript` is the statement check: parse, decompose, list what is
 * refused with its position, and say for each query what has to be bound. `buildScript` writes the steps of the chosen
 * query. Both take the engine's `decompose` as a function so that a test needs no page; the Worker's side
 * (`worker-import.ts`) hands them the loaded engine.
 */
import { readDecomposed } from "./decompose.js";
import type { Decomposed } from "./decompose.js";
import { envOf, queriesOf, refusedOf, walkQuery } from "./resolve.js";
import { MAX_IMPORT_CHARS } from "./wire.js";
import type { AnalyseAnswer, BuildAnswer, BuildPayload } from "./wire.js";

export { IMPORT_KIND, MAX_IMPORT_CHARS } from "./wire.js";
export type {
  AnalyseAnswer,
  BuildAnswer,
  BuildPayload,
  ImportPayload,
  WireBinding,
  WireName,
  WireQuery,
  WireRefused,
} from "./wire.js";

/** The engine's `decompose`: the text of a script in, the JSON text of the answer out. */
export type DecomposeFn = (script: string) => string;

type Read =
  | { readonly ok: true; readonly value: Decomposed }
  | { readonly ok: false; readonly answer: Extract<AnalyseAnswer, { ok: false }> };

function read(text: string, decompose: DecomposeFn): Read {
  if (text.length > MAX_IMPORT_CHARS) {
    return {
      ok: false,
      answer: {
        ok: false,
        message: `The script is longer than ${MAX_IMPORT_CHARS.toLocaleString("en")} characters.`,
      },
    };
  }
  if (text.trim() === "") {
    return { ok: false, answer: { ok: false, message: "There is no script to import." } };
  }
  const r = readDecomposed(decompose(text));
  if (r.ok) return r;
  return {
    ok: false,
    answer: {
      ok: false,
      message: r.message,
      ...(r.line === undefined ? {} : { line: r.line }),
      ...(r.column === undefined ? {} : { column: r.column }),
    },
  };
}

/**
 * The statement check. A syntax error is an `ok: false` answer with its position and nothing is imported. Otherwise every
 * statement the pack does not write is listed in `refused` with its position, and each query says which names it needs bound
 * and which of its expressions have no step.
 */
export function analyseScript(text: string, decompose: DecomposeFn): AnalyseAnswer {
  const r = read(text, decompose);
  if (!r.ok) return r.answer;
  const env = envOf(r.value);
  const queries = queriesOf(env);
  return {
    ok: true,
    refused: refusedOf(r.value),
    queries,
    defaultQuery: queries.at(-1)?.id ?? null,
  };
}

/** The steps of the chosen query, with the free names bound as asked. */
export function buildScript(payload: BuildPayload, decompose: DecomposeFn): BuildAnswer {
  const r = read(payload.text, decompose);
  if (!r.ok) return { ok: false, message: r.answer.message };
  const env = envOf(r.value);
  const q = env.queries.find((x) => x.id === payload.query);
  if (q === undefined) return { ok: false, message: "The script has no such query." };
  const w = walkQuery(env, q.statement, payload.bindings);
  if (w.blocked.length > 0) {
    const first = w.blocked[0];
    return {
      ok: false,
      message: `The query cannot be imported: ${first?.message ?? "an expression has no step"} (line ${first?.line ?? 1}, column ${first?.column ?? 1}).`,
    };
  }
  if (w.steps.length === 0) return { ok: false, message: "The query has no steps." };
  return {
    ok: true,
    steps: w.steps,
    notes: w.notes.map((message) => ({ message, paths: [] })),
  };
}
