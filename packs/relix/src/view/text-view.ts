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
 * The pack's "View as Relix" as a `TextView` of the page entry: what the "View as text" dialog shows for a recipe of Relix
 * steps (RELIX.md section 9.1; RELIX-LANES section 5.3). The page holds no engine: it builds the request and asks the bake
 * Worker, which has the engine, through the dialog's `ext.view` channel (`TextViewRequest.extView`). The Worker's side is
 * `worker-view.ts`; both read `ViewPayload`.
 */
import type { TextView, TextViewResult } from "@forge/packs/page";
import { hasRelixSteps } from "./applies.js";
import type { ViewRecipe } from "./build.js";
import { MAX_DATA_ROWS } from "./data.js";

/** The `kind` of the `ext.view` requests of this pack. */
export const VIEW_KIND = "relix";

/** One tab's text is sent only up to this size, and all of them up to the total. */
const MAX_TAB_UNITS = 512 * 1024;
const MAX_TABS_UNITS = 2 * 1024 * 1024;

/** The JSON text of an `ext.view` request of this pack. */
export interface ViewPayload {
  readonly recipe: unknown;
  readonly spelling: "keywords" | "glyphs";
  readonly includeData: boolean;
  readonly tabs: readonly { readonly name: string; readonly text: string }[];
  readonly activeTab?: string;
}

export function createRelixTextView(): TextView {
  return {
    id: "relix",
    label: "Relix",
    title: "View as Relix",
    notesHeading: "What the text leaves out",
    applies: (recipe) => hasRelixSteps(recipe as ViewRecipe),
    options: [
      {
        id: "spelling",
        label: "Spelling",
        kind: "choice",
        choices: [
          { value: "keywords", label: "Keywords" },
          { value: "glyphs", label: "Symbols" },
        ],
        default: "keywords",
      },
      {
        id: "data",
        label: "Include data",
        kind: "bool",
        default: false,
        hint: `Writes the tables that Relix input steps read as inline tables, at most ${MAX_DATA_ROWS} rows each, so that the script runs on its own.`,
      },
    ],
    async render(request, signal): Promise<TextViewResult> {
      if (request.extView === undefined) {
        return {
          ok: false,
          message: "The Relix engine is not reachable from this page.",
          notes: [],
        };
      }
      const includeData = request.options["data"] === true;
      const tabs: { name: string; text: string }[] = [];
      let total = 0;
      if (includeData) {
        const decoder = new TextDecoder();
        for (const t of request.tabs) {
          if (t.bytes.length > MAX_TAB_UNITS || total + t.bytes.length > MAX_TABS_UNITS) continue;
          total += t.bytes.length;
          tabs.push({ name: t.name, text: decoder.decode(t.bytes) });
        }
      }
      const payload: ViewPayload = {
        recipe: request.recipe,
        spelling: request.options["spelling"] === "glyphs" ? "glyphs" : "keywords",
        includeData,
        tabs,
        ...(request.activeTab === undefined ? {} : { activeTab: request.activeTab }),
      };
      const a = await request.extView(VIEW_KIND, JSON.stringify(payload), signal);
      if (a.status === "ok") return { ok: true, text: a.text, notes: a.notes };
      if (a.status === "failed") return { ok: false, message: a.message, notes: a.notes };
      return {
        ok: false,
        message:
          a.reason === "busy"
            ? "The pipeline is running. Try again when it has finished."
            : `The text could not be made (${a.reason}).`,
        notes: [],
      };
    },
  };
}
