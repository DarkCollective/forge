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

// Messages and op docs name an option as the app labels it: every quoted `"Label" (math.key)` in the pack's sources and
// vocabularies has the label that the math pack's manifest declares for the key. `testFileUrl` is the `import.meta.url` of a
// file in the `test` folder of a pack beside `packs/math`.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

export function describeMathOptionLabels(testFileUrl: string): void {
  const read = (path: string): string =>
    readFileSync(fileURLToPath(new URL(path, testFileUrl)), "utf8");

  const manifest = JSON.parse(read("../../math/manifest.json")) as {
    options: readonly { key: string; label: string }[];
  };
  const LABELS = new Map(manifest.options.map((o) => [o.key, o.label]));

  const files = ["../src/", "../vocab/"].flatMap((dir) =>
    readdirSync(fileURLToPath(new URL(dir, testFileUrl)), { recursive: true, encoding: "utf8" })
      .filter((name) => /\.(ts|fth)$/.test(name))
      .map((name) => `${dir}${name}`),
  );

  test("every option named with a label uses the manifest's label", () => {
    const named = files.flatMap((file) =>
      // a quotation mark is escaped inside an FL string
      [
        ...read(file)
          .replaceAll('\\"', '"')
          .matchAll(/"([^"\n]*)" \((math\.[a-z]+)\)/g),
      ].map(([, label, key]) => ({ file, key, label })),
    );
    expect(named.length).toBeGreaterThan(0);
    expect(named).toEqual(named.map((n) => ({ ...n, label: LABELS.get(n.key as string) })));
  });
}
