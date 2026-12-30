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

// The variables that a shared link brings (UI.md section 5.6). They wait here until the user says which ones to store.
import type { ShareVariable } from "@forge/recipe";
import { actions, store } from "../state/app.js";
import { createStore } from "../state/store.js";
import { describeVariable } from "./describe.js";
import { getVariableStore } from "./instance.js";
import type { Variable } from "./variable.js";

export interface Brought {
  readonly variable: Variable;
  /** The user's own variable of that name, which has another value. */
  readonly mine: Variable | undefined;
}

export const linkUi = createStore<{ readonly pending: readonly Brought[] }>({ pending: [] });

/** The variables of a link that the user does not have with the same value. What is no value is left out. */
export function broughtBy(
  variables: readonly ShareVariable[],
  own: (name: string) => Variable | undefined,
): readonly Brought[] {
  return variables.flatMap(({ name, data }) => {
    const variable = describeVariable(name, data);
    const mine = own(name);
    return variable === null || mine?.data === data ? [] : [{ variable, mine }];
  });
}

let newest = 0;

/** A link was opened: ask about its variables, in place of those of a link before it. */
export async function receiveVariables(variables: readonly ShareVariable[]): Promise<void> {
  const mine = ++newest;
  const kept = getVariableStore();
  await kept.ready;
  if (mine !== newest) return;
  const pending = broughtBy(variables, (name) => kept.get(name));
  linkUi.set({ pending });
  if (pending.length > 0) actions.openDialog("link-variables");
  else if (store.get().ui.dialog === "link-variables") actions.closeDialog();
}
