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
 * The page entry of the symbolic pack (PACKS.md section 4.5). `sym` has a viewer, the 2-D layout of the expression with its
 * text under it (M4.6, M6.1), and the parameter helper of `ext{sym}` (M6.3); `symlib` has neither and shows its text form.
 */

import { createSymViewer } from "./kinds/sym/view.js";
import { createSymHelper } from "./ui/helper.js";

/** What a pack's page entry default-exports; the factories' types are the viewer's and the helper's own. */
export interface PagePack {
  readonly packApi: number;
  readonly viewers: Readonly<Record<string, () => { readonly kind: string }>>;
  readonly helpers: Readonly<Record<string, () => { readonly kind: string }>>;
}

const pack: PagePack = {
  packApi: 1,
  viewers: { sym: createSymViewer },
  helpers: { sym: createSymHelper },
};

export default pack;
