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

// "Open in console" (UI.md section 5.9): the pipeline and its input at the prompt of the console. Nothing runs until Enter.
import { compileRecipe } from "@forge/recipe";
import { offerLine } from "../console/handoff.js";
import { promptLine } from "../console/from-pipeline.js";
import { recipeCatalogue } from "../packs/view.js";
import { FORGE_EVENTS } from "../state/events.js";
import type { FocusPaneDetail } from "../state/events.js";
import { actions, store } from "../state/app.js";

/** From `source`, an element inside the app. A pipeline with problems shows them in "View as FL" instead. */
export function openInConsole(source: HTMLElement): void {
  const s = store.get();
  if (s.catalogue.status !== "ready") return;
  if (s.recipe.steps.length === 0) {
    actions.announce("The pipeline is empty: add an operation first");
    return;
  }
  const outcome = compileRecipe(s.recipe, recipeCatalogue(s) ?? s.catalogue.catalogue);
  if (!outcome.ok) {
    actions.openDialog("fl");
    return;
  }
  const input = s.inputs.find((t) => t.id === s.activeInputId)?.bytes ?? new Uint8Array();
  offerLine(promptLine(outcome.text, input));
  actions.closeDialog();
  source.dispatchEvent(
    new CustomEvent<FocusPaneDetail>(FORGE_EVENTS.focusPane, {
      detail: { pane: "console" },
      bubbles: true,
      composed: true,
    }),
  );
  actions.announce("The pipeline is at the prompt of the console. Press Enter to run it.");
}
