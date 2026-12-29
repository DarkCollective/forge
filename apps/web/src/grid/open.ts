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
 * The door to the grid editor (UI-TOOLKIT.md section 3.7). The editor is a dialog that loads when it is first opened; the
 * places that open it (an ext parameter, the Input pane) hold only this.
 */
import type { GridFormat } from "../packs/page-types.js";
import { actions } from "../state/app.js";

export interface GridRequest {
  /** What is being edited, for the heading: "table of inline", "Input 1". */
  readonly subject: string;
  /** The text as it is now. */
  readonly text: string;
  /** The formats the text can be written in, at least one, and the one it is in. */
  readonly formats: readonly GridFormat[];
  readonly index: number;
  /** A limit of the place on the text, in code points, besides the format's own. */
  readonly maxChars?: number;
  /** Takes the new text. Not called when the person closes the editor or changed nothing. */
  readonly apply: (text: string) => void;
}

let request: GridRequest | null = null;

/** The request of the dialog that is open, or being opened. */
export function gridRequest(): GridRequest | null {
  return request;
}

/** Opens the editor. Resolves to false when it could not be loaded, which is said to the person. */
export async function openGridEditor(next: GridRequest): Promise<boolean> {
  request = next;
  try {
    await import("./forge-grid-dialog.js");
  } catch {
    if (request === next) request = null;
    actions.announce("The grid editor could not be loaded.");
    return false;
  }
  // A second click while the first was loading: the newest one opens.
  if (request === next) actions.openDialog("grid");
  return true;
}
