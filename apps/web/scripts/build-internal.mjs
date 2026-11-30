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

// The second build (PACKS.md section 3.6): the app with the internal packs, into apps/web/internal/dist, for the pack
// end-to-end test (`npm run e2e:packs`) and `gate4:browser --packs`. The first build, `npm run build`, is the production
// selection and is not touched: the committed registries stay as they are, the internal ones are written to
// apps/web/internal/gen and stand in for them during this build only.
//
//   1. build every pack under packs/ (tsc to its dist);
//   2. `packs:gen --internal --out-dir apps/web/internal/gen`: validate, write the fragments and the two registries;
//   3. `vite build` with FORGE_PACKS_INTERNAL=1, FORGE_WEB_OUT and FORGE_PACKS_REGISTRY_DIR set.
//
// `--gen-only` stops after step 2: `gate4:browser --packs` needs the registries and the pack builds, not the app build.
//
// Run it after `npm run build` (it needs the built packages). The size report goes to reports/packs-internal.json.
/* global console, process, URL */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const root = join(web, "..", "..");
const gen = join(web, "internal", "gen");

function run(cmd, args, cwd, env = {}) {
  const r = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    env: { ...process.env, ...env },
    shell: process.platform === "win32",
  });
  if (r.status !== 0) {
    console.error(`build-internal: '${cmd} ${args.join(" ")}' failed`);
    process.exit(r.status ?? 1);
  }
}

const packs = readdirSync(join(root, "packs")).filter(
  (d) =>
    !d.startsWith("_") && !d.startsWith(".") && existsSync(join(root, "packs", d, "manifest.json")),
);
for (const d of packs) run("npm", ["run", "build", "-w", `packs/${d}`], root);

run(
  "node",
  [join(root, "packages", "packs", "dist", "gen", "cli.js"), "--internal", "--out-dir", gen],
  root,
);
if (process.argv.includes("--gen-only")) process.exit(0);
run("npx", ["vite", "build"], web, {
  FORGE_PACKS_INTERNAL: "1",
  FORGE_WEB_OUT: "internal/dist",
  FORGE_PACKS_REGISTRY_DIR: gen,
});
