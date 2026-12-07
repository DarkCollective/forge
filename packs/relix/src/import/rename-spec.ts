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
 * The engine's `decompose` gives the spec of a rename clause without the backticks of its names: `(\`User Id\` -> user)` is
 * `(User Id -> user)`, which no longer reads as the clause it came from (the same fault as in `print`, see
 * `view/shield.ts`). The names are quoted again here, with the rule of the printer (`ident`), so that the step's parameter
 * is a clause the engine reads. A name that holds a comma or the arrow itself cannot be told from the separators of the
 * text, so a spec that does not split into the shapes the engine writes is returned as it is.
 */
import { ident } from "../kinds/relation/print.js";

/** The spec of a rename clause as `decompose` reports it, with its names quoted as the printer quotes them. */
export function requoteRenameSpec(spec: string): string {
  const text = spec.trim();
  const list = /^E\s*\(([\s\S]*)\)$/.exec(text);
  if (list !== null) {
    const names = (list[1] as string).split(",").map((n) => n.trim());
    return names.some((n) => n === "") ? spec : `E (${names.map(ident).join(", ")})`;
  }
  const pairs = /^\(([\s\S]*)\)$/.exec(text);
  if (pairs === null) return spec;
  const parts: string[] = [];
  for (const pair of (pairs[1] as string).split(",")) {
    const sides = pair.split(/->|→/).map((s) => s.trim());
    if (sides.length !== 2 || sides.some((s) => s === "")) return spec;
    parts.push(`${ident(sides[0] as string)} -> ${ident(sides[1] as string)}`);
  }
  return `(${parts.join(", ")})`;
}
