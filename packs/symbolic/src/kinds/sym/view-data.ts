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
 * The `view` of the `sym` kind (UI-TOOLKIT.md section 1.2: structured-clone-safe, run in the Worker): the 2-D lines of the
 * expression at the width of the output pane (`VIEW_WIDTH`), cut to the rows the host asks for. The canonical text is not
 * in the view: the host sends it as `output.text`, the always-present text fallback. A layout that cannot be made (a
 * picture over the cell limit) is an empty view with a note, never an error: the output still shows the text.
 */
import { ForgeError } from "@forge/lang";
import { layoutLines } from "../../kernel/layout.js";
import type { SymPayload } from "../../kernel/types.js";
import { defaultOps } from "./payload.js";
import type { SymView } from "./view.js";

/** The width the viewer lays out at: wide enough for a long sum, narrow enough for a side pane. */
export const VIEW_WIDTH = 80;

export function symView(p: SymPayload, o: { readonly maxRows: number }): SymView {
  try {
    const all = layoutLines(defaultOps(), p.root, VIEW_WIDTH);
    const rows = Math.max(1, Math.min(o.maxRows, all.length));
    const short = all.length > rows;
    const lines = short ? [...all.slice(0, rows - 1), "…"] : all;
    // The layout ends a line that is too wide, and a picture over its line limit, in an ellipsis: a cut too.
    const cut = short || all.some((l) => l.endsWith("…"));
    return {
      lines,
      nodes: p.nodes,
      width: VIEW_WIDTH,
      cut,
    };
  } catch (e) {
    if (e instanceof ForgeError)
      return { lines: [], nodes: p.nodes, width: VIEW_WIDTH, cut: false, note: e.message };
    throw e;
  }
}
