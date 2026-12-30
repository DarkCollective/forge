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
 * The variable host of the vocabulary `var`. The variables belong to whoever drives the run (the console, the baker), so
 * the primitives ask a host installed for that run, keyed by its abort signal, exactly as `input:tab` does
 * (src/input-host.ts): nothing is global. A runtime that no one drives has no host: it finds no variables and stores none.
 */
import type { AbortSignalLike, Value } from "@forge/lang";

export interface VariableHost {
  /** Throws `E_PARAM_INVALID` for a name that is not one, a value that has no text form, or no room. */
  store(name: string, value: Value): void;
  /** Throws `E_PARAM_INVALID` when there is no such variable or its pack is off. */
  recall(name: string): Value;
  /** Throws `E_PARAM_INVALID` when there is no such variable. */
  remove(name: string): void;
  names(): readonly string[];
  /** The size of the text of a variable, 0 for none: what a word that reads or writes it is charged for. */
  size(name: string): number;
}

/** The `detail` of the error for a variable that is not there, shared by the primitive and the baker's early check. */
export function noSuchVariableDetail(name: string): {
  reason: "no-such-variable";
  variable: string;
} {
  return { reason: "no-such-variable", variable: [...name].slice(0, 80).join("") };
}

/** The message of that error; `names` are those there are, for a name that differs in its capitals only. */
export function noSuchVariableMessage(name: string, names: readonly string[]): string {
  const { variable } = noSuchVariableDetail(name);
  const other = names.find((n) => n.toLowerCase() === name.toLowerCase());
  const hint = other === undefined ? "" : ` (there is '${other}': capitals count)`;
  return `there is no variable named '${variable}'${hint}`;
}

const hosts = new WeakMap<object, VariableHost>();

/** Installs the host for the run that owns `signal`; the returned function removes it. */
export function provideVariableHost(signal: AbortSignalLike, host: VariableHost): () => void {
  hosts.set(signal, host);
  return () => {
    if (hosts.get(signal) === host) hosts.delete(signal);
  };
}

export function variableHostFor(signal: AbortSignalLike | undefined): VariableHost | undefined {
  return signal === undefined ? undefined : hosts.get(signal);
}
