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
 * The third layer of RELIX.md section 11.2. A printed script holds only the statements the printer wrote: its declarations
 * (an inline table, a generator source, a view) and the one query. The first two layers (the shape check and the engine's
 * fragment check) look at one clause; this one looks at the whole script, with the engine's `decompose`, so a clause that got
 * past both and closed its wrapper early (a text built before the engine was loaded is only shape-checked) is found by what it
 * added: one more statement. Nothing is run, and nothing is shown, of a script that fails it.
 */
import { ForgeError } from "@forge/lang";
import type { RelixWeb } from "../engine/relix-web.mjs";

/** The statement kinds of the engine's `decompose` that the printer writes. */
const WRITTEN = new Set(["source", "relation", "inline-table", "query"]);

/** The error of a script that holds more (or other) statements than the printer wrote. */
export function extraStatements(why: string): ForgeError {
  return new ForgeError({
    code: "E_PARAM_INVALID",
    message: `the relation prints a script that holds more than the relation: ${why}`,
    detail: { source: "relix", constraint: "one statement for each declaration, then the query" },
  });
}

/**
 * Throws `E_PARAM_INVALID` unless `script` is exactly `declarations` statements the printer writes and then one `query`.
 * A script the engine cannot parse is no concern of this check: the engine reports it with its own message and position.
 */
export function assertStatements(engine: RelixWeb, script: string, declarations: number): void {
  let answer: {
    ok?: boolean;
    statements?: { kind?: string; type?: string }[];
    refused?: unknown[];
  };
  try {
    answer = JSON.parse(engine.decompose(script)) as typeof answer;
  } catch {
    throw extraStatements("the engine's answer could not be read");
  }
  if (answer.ok !== true) return;
  const statements = answer.statements ?? [];
  const bad = statements.find(
    (st) => !WRITTEN.has(st.kind ?? "") || (st.kind === "source" && st.type !== "generator"),
  );
  if (
    bad !== undefined ||
    (answer.refused ?? []).length > 0 ||
    statements.length !== declarations + 1 ||
    statements[statements.length - 1]?.kind !== "query"
  ) {
    throw extraStatements(`it has ${statements.length} statements, not ${declarations + 1}`);
  }
}
