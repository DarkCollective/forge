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
 * Who answers the vocabulary `ask` in a run, keyed by the run's abort signal as the variable host is
 * (src/variable-host.ts). Two things can: values given beforehand with `ask:as`, which is what a pipeline step does with
 * its fields, and a host that asks a person, which only the console installs.
 */
import type { AbortSignalLike, Value } from "@forge/lang";
import type { AskForm } from "./ask-fields.js";

export interface AskHost {
  /** The values of `form.fields`, in order, each accepted by `acceptAnswer`. Rejects with `E_ABORTED` on Cancel. */
  ask(form: AskForm): Promise<readonly Value[]>;
}

const hosts = new WeakMap<object, AskHost>();
const given = new WeakMap<object, Map<string, Value>>();

/** Installs the host for the run that owns `signal`; the returned function removes it. */
export function provideAskHost(signal: AbortSignalLike, host: AskHost): () => void {
  hosts.set(signal, host);
  return () => {
    if (hosts.get(signal) === host) hosts.delete(signal);
  };
}

export function askHostFor(signal: AbortSignalLike | undefined): AskHost | undefined {
  return signal === undefined ? undefined : hosts.get(signal);
}

/** Give a value beforehand; false when the run has no signal to keep it under. */
export function giveAnswer(
  signal: AbortSignalLike | undefined,
  name: string,
  value: Value,
): boolean {
  if (signal === undefined) return false;
  let answers = given.get(signal);
  if (answers === undefined) given.set(signal, (answers = new Map()));
  answers.set(name, value);
  return true;
}

export function givenAnswer(signal: AbortSignalLike | undefined, name: string): Value | undefined {
  return signal === undefined ? undefined : given.get(signal)?.get(name);
}
