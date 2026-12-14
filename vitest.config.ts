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
import { defineConfig } from "vitest/config";

// The repo needs Node 22 or later (engines in package.json, .nvmrc). On older V8 vitest workers crash with
// RepresentationChangerError / write EPIPE, so fail here with the reason instead.
const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 22) {
  throw new Error(
    `This repo needs Node 22 or later (see engines in package.json and .nvmrc); running ${process.version}. ` +
      `Older V8 crashes vitest workers (RepresentationChangerError / write EPIPE). Switch Node and run again.`,
  );
}

export default defineConfig({
  test: {
    projects: ["packages/*", "apps/web", "packs/*/vitest.config.ts"],
  },
});
