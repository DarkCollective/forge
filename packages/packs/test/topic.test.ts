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
 * M5.0: the topic-pack profile, `topic-profile` (PACKS.md section 2.4, MATH.md section 8). The manifests under
 * `manifests/topic/` are added to the fixture tree beside a stand-in kernel pack `math` and a pack `plain` that is
 * neither a kernel pack nor a topic pack, and `packs:gen` is run on it.
 */
import { afterEach, describe, expect, test } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { GenProblem } from "../src/gen/types.js";
import { makeTree } from "./tree.js";
import type { TestTree } from "./tree.js";

const corpus = join(dirname(fileURLToPath(import.meta.url)), "manifests", "topic");
const files = (dir: "valid" | "invalid"): string[] => readdirSync(join(corpus, dir)).sort();
const manifest = (dir: "valid" | "invalid", file: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(corpus, dir, file), "utf8")) as Record<string, unknown>;

const trees: TestTree[] = [];
afterEach(() => {
  for (const t of trees.splice(0)) t.dispose();
});

/** Write a pack with the manifest and every file it names. */
function add(t: TestTree, m: Record<string, unknown>): void {
  const id = m["id"] as string;
  const root = `packs/${id}`;
  t.write(`${root}/manifest.json`, JSON.stringify(m, null, 2) + "\n");
  t.write(`${root}/package.json`, `{ "name": "@forge/pack-${id}" }\n`);
  for (const v of m["vocabularies"] as { name: string }[]) {
    t.write(`${root}/vocab/${v.name}.fth`, `IN: ${v.name}\n`);
  }
  for (const file of ["src/worker.ts", "src/page.ts", "src/kinds/point/parse.ts"]) {
    t.write(`${root}/${file}`, "export {};\n");
  }
  t.write(`${root}/NOTICE`, "A notice.\n");
  t.write(`${root}/engine/e.mjs`, "export {};\n");
}

/** A manifest like the valid topic one, with another id and other requirements. */
function like(id: string, requires: string[]): Record<string, unknown> {
  return {
    ...manifest("valid", "topic.json"),
    id,
    requires: { packApi: 1, packs: requires },
    vocabularies: [{ name: id }],
  };
}

/** The fixture tree with the stand-in kernel pack and the plain pack. */
function tree(): TestTree {
  const t = makeTree();
  trees.push(t);
  add(t, like("math", []));
  add(t, like("plain", []));
  return t;
}

async function profile(t: TestTree, internal = true): Promise<GenProblem[]> {
  const r = await t.run({ internal, skipRuntime: true });
  return r.problems.filter((p) => p.code === "topic-profile");
}

describe("topic-profile", () => {
  test("valid topic packs, one of them through another topic pack, pass packs:gen whole", async () => {
    const t = tree();
    for (const f of files("valid")) add(t, manifest("valid", f));
    expect((await t.run({ internal: true })).problems).toEqual([]);
  });

  test.each(files("invalid"))("%s is refused", async (file) => {
    const t = tree();
    add(t, manifest("invalid", file));
    const problems = await profile(t);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every((p) => p.pack === "topic")).toBe(true);
  });

  test("a primitive is refused, with the pack id, the file and the reason", async () => {
    const t = tree();
    add(t, manifest("valid", "topic.json"));
    t.write("packs/topic/src/prims/topic.ts", "export {};\n");
    const r = await t.run({ internal: true });
    expect(r.problems).toEqual([
      {
        code: "topic-profile",
        pack: "topic",
        path: "src/prims/topic.ts",
        message:
          "'topic' is a topic pack (it builds on a kernel pack), which is FL vocabularies only: it may not have primitives",
      },
    ]);
  });

  test("the profile holds for a pack that reaches a kernel pack only through a topic pack", async () => {
    const t = tree();
    add(t, manifest("valid", "topic.json"));
    add(t, like("deeper", ["topic"]));
    t.write("packs/deeper/src/prims/deeper.ts", "export {};\n");
    expect((await profile(t)).map((p) => p.pack)).toEqual(["deeper"]);
  });

  test("an internal topic pack is checked in a build that does not select it", async () => {
    const t = tree();
    add(t, manifest("valid", "topic.json"));
    t.write("packs/topic/src/prims/topic.ts", "export {};\n");
    expect(await profile(t, false)).toHaveLength(1);
  });

  test("a pack that builds on no kernel pack, and a first-party kind owner, are not topic packs", async () => {
    const t = tree();
    t.write("packs/plain/src/prims/plain.ts", "export {};\n");
    add(t, like("qty", ["math"]));
    t.write("packs/qty/src/prims/qty.ts", "export {};\n");
    expect(await profile(t)).toEqual([]);
  });
});
