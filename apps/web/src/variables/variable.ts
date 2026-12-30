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
// What a kept variable is, from `@forge/ops/variables`, and what the list of them offers for editing.
import type { Variable } from "@forge/ops/variables";

export * from "@forge/ops/variables";

/** The text that the panel offers for editing, or null for a value that is edited by recalling and storing it. */
export function editText(variable: Variable): string | null {
  try {
    const saved = JSON.parse(variable.data) as unknown;
    if (!Array.isArray(saved)) return null;
    const [tag, body, text] = saved as unknown[];
    if (tag === "bool") return String(body);
    if ((tag === "int" || tag === "num" || tag === "str") && typeof body === "string") return body;
    return tag === "ext" && typeof text === "string" ? text : null;
  } catch {
    return null;
  }
}
