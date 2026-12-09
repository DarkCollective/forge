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
 * The Worker's side of "View as Relix": the viewer that `activate` registers for `ext.view` requests of kind `relix`. It
 * reads the page's `ViewPayload`, prints with the engine that this Worker holds (loaded on first use, as every engine call
 * is), and answers with the text and the list of what it leaves out. It never throws for a bad payload: it answers `failed`.
 */
import type { ExtViewAnswer, ExtViewRequest } from "@forge/ops";
import { viewAsRelix } from "./index.js";
import type { ViewRecipe } from "./index.js";
import type { ViewPayload } from "./text-view.js";

export async function answerView(request: ExtViewRequest): Promise<ExtViewAnswer> {
  let payload: ViewPayload;
  try {
    payload = JSON.parse(request.payload) as ViewPayload;
    if (
      typeof payload !== "object" ||
      payload === null ||
      !Array.isArray((payload.recipe as ViewRecipe | null)?.steps)
    ) {
      throw new Error("no pipeline");
    }
  } catch {
    return { status: "failed", message: "The request for the text was not understood.", notes: [] };
  }
  const encoder = new TextEncoder();
  const r = await viewAsRelix(payload.recipe as ViewRecipe, {
    spelling: payload.spelling === "glyphs" ? "glyphs" : "keywords",
    includeData: payload.includeData === true,
    tabs: (payload.tabs ?? []).map((t) => ({ name: t.name, bytes: encoder.encode(t.text) })),
    ...(payload.activeTab === undefined ? {} : { defaultName: payload.activeTab }),
  });
  const notes = r.lost.map((l) => ({ message: l.message, paths: l.paths }));
  return r.ok
    ? { status: "ok", text: r.text, notes }
    : { status: "failed", message: r.message, notes };
}
