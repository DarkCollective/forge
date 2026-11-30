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
 * The one fixed table of capability sentences (PACKS.md section 2.8, decision PK15; UI-TOOLKIT.md section 6.2). An
 * effect label or a CSP source maps to one sentence written here. A pack author writes no sentence, and nothing from a
 * manifest, a link or a recipe reaches the text: an entry the table does not know gets the generic line below.
 */
import type { PackStatus } from "../state/types.js";

const EFFECTS: Readonly<Record<string, string>> = Object.freeze({
  "+async": "waits for browser features such as WebCrypto",
  "+random": "draws random numbers",
  "+time": "reads the clock",
  "+media": "decodes and encodes images, audio and video in your browser",
});

const CSP: Readonly<Record<string, string>> = Object.freeze({
  "img-src blob:": "shows images that it makes",
  "img-src data:": "shows inline images",
  "media-src blob:": "plays audio and video that it produces",
  "media-src data:": "plays inline audio and video",
  "font-src blob:": "uses fonts that it makes",
  "font-src data:": "uses inline fonts",
});

const UNKNOWN = "uses a capability that this version of Forge does not describe";

export const NO_CAPABILITIES = "No extra capabilities.";

/** The sentence of one effect label. */
export function effectSentence(label: string): string {
  return EFFECTS[label] ?? UNKNOWN;
}

/** The sentence of one CSP source, as `<directive> <source>`. */
export function cspSentence(directive: string, source: string): string {
  return CSP[`${directive} ${source}`] ?? UNKNOWN;
}

/** The sentences of a capability request, without repeats, in a fixed order. */
export function capabilitySentences(capabilities: {
  readonly effects: readonly string[];
  readonly csp: Readonly<Record<string, readonly string[]>>;
}): readonly string[] {
  const out: string[] = [];
  for (const e of capabilities.effects) out.push(effectSentence(e));
  for (const directive of Object.keys(capabilities.csp).sort()) {
    for (const source of capabilities.csp[directive] ?? [])
      out.push(cspSentence(directive, source));
  }
  return [...new Set(out)];
}

/** The words of a state, for the row and for the screen reader. */
export const STATUS_WORDS: Readonly<Record<PackStatus, string>> = Object.freeze({
  off: "Off",
  loading: "Turning on",
  on: "On",
  failed: "Did not load",
  "needs-review": "Needs review",
  unavailable: "Not in this version",
  blocked: "Blocked",
});
