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
 * The page entry of the qty pack (PACKS.md section 4.5). The kinds have no viewer yet: the page shows their text form
 * (a quantity viewer, if wanted, is later work).
 */

import { createQtyHelper } from "./page/helpers/qty.js";

/** What a pack's page entry default-exports; the factories are typed by the work package that adds a viewer. */
export interface PagePack {
  readonly packApi: number;
  readonly viewers: Readonly<Record<string, () => { readonly kind: string }>>;
  readonly helpers: Readonly<Record<string, () => { readonly kind: string }>>;
}

const pack: PagePack = {
  packApi: 1,
  viewers: {},
  helpers: { qty: createQtyHelper },
};

export default pack;
