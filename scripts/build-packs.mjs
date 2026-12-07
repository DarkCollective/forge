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

// Builds every pack under packs/ (tsc to its dist), so that the committed registries, which import the stable packs
// (`@forge/pack-<id>/worker`, `/page`), resolve on a clean checkout. Run after the packages are built and before the
// app is typechecked or built (root `build` and `typecheck`). With `--gen` it then runs `packs:gen`, which writes the
// fragments the app imports (`catalogue.json`, `help.json`, `checks.json`).
/* global console, process, URL */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function run(args) {
  const r = spawnSync("npm", args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (r.status !== 0) {
    console.error(`build-packs: 'npm ${args.join(" ")}' failed`);
    process.exit(r.status ?? 1);
  }
}

const packs = readdirSync(join(root, "packs")).filter(
  (d) =>
    !d.startsWith("_") && !d.startsWith(".") && existsSync(join(root, "packs", d, "manifest.json")),
);
for (const d of packs) run(["run", "build", "-w", `packs/${d}`]);
if (process.argv.includes("--gen")) run(["run", "packs:gen"]);
