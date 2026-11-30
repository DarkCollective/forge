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
import type { Plugin } from "vite";

/**
 * The second build (PACKS.md section 3.6): stands the two registries that `packs:gen --out-dir <dir>` wrote into `dir` in
 * for the committed generated ones, so that a build can have the internal packs while the committed registries stay the
 * production selection. With no directory the plugin does nothing. `dir` is an absolute path. Used by the app's Vite
 * config and by the harness of `gate4:browser --packs`, for the page build and for the worker build.
 */
export function packRegistryOverride(dir: string | undefined): Plugin {
  return {
    name: "forge-pack-registry-override",
    enforce: "pre",
    resolveId(source, importer) {
      if (dir === undefined || importer === undefined) return null;
      const m = /(?:^|\/)(registry|worker-packs)\.generated(?:\.js)?$/.exec(source);
      return m === null ? null : `${dir.replace(/[\\/]+$/, "")}/${m[1]}.generated.ts`;
    },
  };
}
