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
// What a kept variable is (UI.md section 5.6): its name, its value as text, and what the page shows of it. Plain data,
// shared by the page and the console worker.

/** The longest value, in UTF-16 units of its text; a saved stack has the same limit. */
export const MAX_VARIABLE_CHARS = 256 * 1024;
/** The longest total of all values. */
export const MAX_TOTAL_CHARS = 5 * 1024 * 1024;
export const MAX_VARIABLES = 1_000;
export const MAX_NAME_CHARS = 32;

export interface Variable {
  readonly name: string;
  /** The value as tagged JSON, written and read by `fl/stack-values.ts`. */
  readonly data: string;
  /** The tag of the value, or the name of its kind (`matrix`). */
  readonly type: string;
  /** The value as the panel shows it, cut when long. */
  readonly text: string;
}

/** What a line did to the variables. */
export interface VariableChanges {
  readonly set: readonly Variable[];
  readonly removed: readonly string[];
}

/** The numbers that a formula reads as letters. */
const RESERVED: readonly string[] = ["e", "i", "pi"];
/** A name that a formula can use. */
const NAME = /^\p{L}[\p{L}\p{N}_]*$/u;
/** A register of a pipeline (RECIPES.md section 3.2), which may have hyphens. */
const REGISTER = /^[a-z][a-z0-9-]*$/;

/** What is wrong with a name, or null. */
export function nameProblem(name: string): string | null {
  if (name === "") return "a variable needs a name";
  if (name.length > MAX_NAME_CHARS)
    return `the name of a variable has at most ${MAX_NAME_CHARS} characters`;
  if (RESERVED.includes(name)) return `'${name}' is a number, so it cannot name a variable`;
  return NAME.test(name) || REGISTER.test(name)
    ? null
    : `'${name}' cannot name a variable: use letters, digits and _, and start with a letter`;
}

/** A variable from storage or from another realm, which is untrusted input; null for what is not one. */
export function asVariable(v: unknown): Variable | null {
  if (typeof v !== "object" || v === null) return null;
  const { name, data, type, text } = v as Record<string, unknown>;
  return typeof name === "string" &&
    nameProblem(name) === null &&
    typeof data === "string" &&
    data.length <= MAX_VARIABLE_CHARS &&
    typeof type === "string" &&
    typeof text === "string"
    ? { name, data, type, text }
    : null;
}

/** Whether `next` fits beside the other variables; the message when it does not. */
export function roomProblem(
  sizes: ReadonlyMap<string, number>,
  name: string,
  size: number,
): string | null {
  if (size > MAX_VARIABLE_CHARS) return `'${name}' is too large: a variable holds at most 256 KB`;
  if (!sizes.has(name) && sizes.size >= MAX_VARIABLES)
    return `there are ${MAX_VARIABLES} variables already: delete one first`;
  let total = size;
  for (const [other, n] of sizes) if (other !== name) total += n;
  return total > MAX_TOTAL_CHARS
    ? `there is no room for '${name}': all variables together hold at most 5 MB`
    : null;
}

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
