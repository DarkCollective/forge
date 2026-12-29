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
 * The page entry of the math pack (PACKS.md section 4.5): the factory of the `matrix` grid viewer. The other kinds have no
 * viewer: the page shows their text form.
 */
import type { PagePack } from "@forge/packs/page";
import { createCplxHelper, createMatrixHelper, createRatHelper } from "./page/helpers/helpers.js";
import { createMatrixViewer } from "./page/matrix-view.js";

const pack: PagePack = {
  packApi: 1,
  viewers: { matrix: createMatrixViewer },
  helpers: { rat: createRatHelper, cplx: createCplxHelper, matrix: createMatrixHelper },
};

export default pack;
