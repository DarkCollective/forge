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
 * PLACEHOLDER (R13). The `relix-expr` kind, so that the pack's kinds are registered before R3 lands. R3 replaces this file
 * (RELIX.md section 2.3).
 */
import type { ExtKind } from "@forge/lang";
import { checkShape } from "./shape.js";

export interface RelixExprPayload {
  readonly text: string;
}

export const relixExprKind: ExtKind<RelixExprPayload> = {
  kind: "relix-expr",
  equals: (a, b) => a.text === b.text,
  sizeOf: (p) => 64 + p.text.length * 2,
  toText: (p, max) => p.text.slice(0, Math.max(0, max)),
  fromText: (text) => {
    checkShape(text);
    return { text };
  },
};
