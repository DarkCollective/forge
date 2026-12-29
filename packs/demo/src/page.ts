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
 * The page entry of the demo pack (PACKS.md section 4.5): the viewer and the parameter helper of its one kind, keyed by
 * the kind's name. The page loads this module the first time it needs either (the lazy stubs of section 4.5).
 */
import { createTallyHelper } from "./helper.js";
import type { PagePack } from "@forge/packs/page";
import { createTallyViewer } from "./viewer.js";

const pack: PagePack = {
  packApi: 1,
  viewers: { "demo-tally": createTallyViewer },
  helpers: { "demo-tally": createTallyHelper },
};

export default pack;
