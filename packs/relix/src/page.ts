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
 * PLACEHOLDER (R13). The page entry of the relix pack (PACKS.md section 4.5): a viewer for `relation` and a parameter helper
 * for `relix-expr`, so that `viewer-missing` and `helper-missing` hold before R3 lands. They show the text form and accept
 * any non-empty text. R3 (viewer data) and R6/R7 replace this file.
 */
import { checkShape } from "./kinds/relix-expr/shape.js";

interface Output {
  readonly text: string;
}
interface PagePack {
  readonly packApi: number;
  readonly viewers: Readonly<Record<string, () => unknown>>;
  readonly helpers: Readonly<Record<string, () => unknown>>;
}

const pack: PagePack = {
  packApi: 1,
  viewers: {
    relation: () => ({
      kind: "relation",
      noun: "relation",
      render(output: Output): HTMLElement {
        const pre = document.createElement("pre");
        pre.textContent = output.text;
        return pre;
      },
    }),
  },
  helpers: {
    "relix-expr": () => ({
      kind: "relix-expr",
      check(text: string) {
        return checkShape(text).ok
          ? { ok: true }
          : { ok: false, message: "an expression is empty", line: 1, column: 1 };
      },
    }),
  },
};

export default pack;
