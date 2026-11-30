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
 * PLACEHOLDER (R13). The `relation` kind exists so that the pack's manifest, loader and tests can run before R3 lands.
 * R3 replaces this file with the real kind (payload, text form, equality, `sizeOf`, viewer data; RELIX.md section 2.2).
 */
import type { ExtKind } from "@forge/lang";

export interface RelationPayload {
  readonly text: string;
}

export const relationKind: ExtKind<RelationPayload> = {
  kind: "relation",
  equals: (a, b) => a.text === b.text,
  sizeOf: (p) => 64 + p.text.length * 2,
  toText: (p, max) => p.text.slice(0, Math.max(0, max)),
  fromText: (text) => ({ text }),
  view: (p) => ({ text: p.text }),
};
