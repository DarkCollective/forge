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

/* global process */

// Writes `packs/relix/gen/relix-links.json`, the manifest of "Try it in Forge" links for the Relix site (RELIX.md section
// 10.4):
//
//   npm run build && npm run gen:relix:links
//
// The manifest is made by `packs/relix/test/links-lib.ts` (it imports the corpus, encodes and bakes every example, and its
// format and the hash of a script are described in its header). That code is TypeScript and uses the packages as built, so
// this script runs it through the test runner with FORGE_LINKS_WRITE=1, which makes the test write the file before it
// checks it. The run takes about ten seconds. Node 22 or later, as for the rest of the repository.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const vitest = join(root, "node_modules", "vitest", "vitest.mjs");
const r = spawnSync(
  process.execPath,
  [vitest, "run", "--project", "pack-relix", "packs/relix/test/links.test.ts"],
  { cwd: root, stdio: "inherit", env: { ...process.env, FORGE_LINKS_WRITE: "1" } },
);
process.exit(r.status ?? 1);
