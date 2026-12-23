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

// The messages and op docs name an option as the app labels it, `"Exact or approximate" (math.mode)`. This reads every
// such quotation in the sources and checks it against the manifest, so the two cannot drift.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}manifest.json`, "utf8")) as {
  options: { key: string; label: string }[];
};

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => {
    const path = `${dir}/${n}`;
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|fth)$/.test(n) && !/\.test\.ts$/.test(n) ? [path] : [];
  });

const sources = [...files(`${root}src`), ...files(`${root}vocab`)].map((path) => ({
  path,
  // an FL string writes a quotation mark as \"
  text: readFileSync(path, "utf8").replaceAll('\\"', '"'),
}));

describe("option names in messages and docs", () => {
  test("every quoted label is the label of that option in the manifest", () => {
    const seen = new Set<string>();
    for (const { path, text } of sources) {
      for (const m of text.matchAll(/"([^"\n]+)" \((math\.[a-z]+)\)/g)) {
        expect(m[1], `${path}: ${m[2]}`).toBe(manifest.options.find((o) => o.key === m[2])?.label);
        seen.add(m[2] as string);
      }
    }
    expect([...seen].sort()).toEqual(["math.angle", "math.mode"]);
  });

  test("no message tells the reader to set an option by its key alone", () => {
    for (const { path, text } of sources) {
      expect(text, path).not.toMatch(/option math\.[a-z]+ (to )?(approx|deg)/);
    }
  });
});
