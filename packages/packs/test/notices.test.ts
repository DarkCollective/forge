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

// The third-party notices file (PACKS.md decision PK24, question PQ11): what it lists, which packs it lists in each
// build, and that the About page links to it. Fixtures live in this directory and are removed afterwards.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { NOTICES_FILE, type NoticePack, gatherNotices, noticesText } from "../src/gen/notices.js";

const here = dirname(fileURLToPath(import.meta.url));
const REAL_PACKS = resolve(here, "..", "..", "..", "packs");
const ABOUT = resolve(here, "..", "..", "..", "apps", "web", "pages", "about", "index.html");

const relix: NoticePack = {
  id: "relix",
  name: "Relix",
  version: "0.1.0",
  licence: "Apache-2.0",
  notice: "Relix pack\nCopyright 2026 Darkcollective, LLC\n\nThe notice of relix-web follows.\n",
  externalCode: [{ id: "relix-web", version: "1.0.0-rc13+web.1", licence: "Apache-2.0" }],
};
const demo: NoticePack = {
  id: "demo",
  name: "Demo",
  version: "0.1.0",
  licence: "Apache-2.0",
  notice: undefined,
  externalCode: [],
};

describe("noticesText", () => {
  test("a build with no packs says so, and still ends with a newline", () => {
    const text = noticesText([]);
    expect(text).toMatch(/This build includes no packs/);
    expect(text).not.toMatch(/^Pack: /m);
    expect(text.endsWith("\n")).toBe(true);
  });

  test("a pack lists its name, id, version and licence, then its NOTICE", () => {
    const text = noticesText([relix]);
    expect(text).toMatch(/^Pack: Relix \(relix\) 0\.1\.0$/m);
    expect(text).toMatch(/^Licence: Apache-2\.0$/m);
    expect(text).toContain("The notice of relix-web follows.");
  });

  test("each externalCode entry lists its id, version and licence", () => {
    expect(noticesText([relix])).toMatch(
      /^Externally compiled code: relix-web 1\.0\.0-rc13\+web\.1$/m,
    );
  });

  test("a pack without a NOTICE file says so rather than printing nothing", () => {
    expect(noticesText([demo])).toMatch(/This pack has no NOTICE file\./);
  });

  test("packs are listed in the order given", () => {
    const text = noticesText([demo, relix]);
    expect(text.indexOf("Pack: Demo")).toBeLessThan(text.indexOf("Pack: Relix"));
  });
});

describe("gatherNotices over the repository's packs", () => {
  test("the production selection lists relix (stable), not the internal demo pack, and no internal pack", () => {
    const packs = gatherNotices(REAL_PACKS, false);
    const ids = packs.map((p) => p.id);
    expect(ids).toContain("relix");
    expect(ids).not.toContain("demo");
    expect(ids).toEqual([...new Set(ids)].sort());
    const internal = new Set(gatherNotices(REAL_PACKS, true).map((p) => p.id));
    for (const id of ids) expect(internal.has(id)).toBe(true);
    const relix = packs.find((p) => p.id === "relix");
    expect(relix?.notice).toContain("relix-web");
    expect(relix?.externalCode.map((e) => e.id)).toEqual(["relix-web"]);
  });

  test("the build with internal packs lists demo and relix, with relix's NOTICE and externalCode", () => {
    const packs = gatherNotices(REAL_PACKS, true);
    const ids = packs.map((p) => p.id);
    expect(ids).toContain("demo");
    expect(ids).toContain("relix");
    expect(ids).toEqual([...new Set(ids)].sort());
    const r = packs.find((p) => p.id === "relix");
    expect(r?.notice).toContain("relix-web");
    expect(r?.externalCode.map((e) => e.id)).toEqual(["relix-web"]);
    expect(packs.find((p) => p.id === "demo")?.notice).toBeUndefined();
  });
});

describe("gatherNotices over fixture packs", () => {
  let fixtures: string;
  beforeAll(() => {
    fixtures = mkdtempSync(join(here, ".notices-"));
  });
  afterAll(() => {
    rmSync(fixtures, { recursive: true, force: true });
  });

  const writePack = (dir: string, manifest: object, notice?: string) => {
    mkdirSync(join(fixtures, dir), { recursive: true });
    writeFileSync(join(fixtures, dir, "manifest.json"), JSON.stringify(manifest));
    if (notice !== undefined) writeFileSync(join(fixtures, dir, "NOTICE"), notice);
  };

  test("the channel decides which packs a build lists, and a missing NOTICE is an error", () => {
    writePack(
      "alpha",
      {
        id: "alpha",
        name: "Alpha",
        version: "1.0.0",
        channel: "production",
        licence: "MIT",
        notice: "NOTICE",
      },
      "Alpha notice\n",
    );
    writePack("beta", {
      id: "beta",
      name: "Beta",
      version: "1.0.0",
      channel: "internal",
      licence: "MIT",
    });
    expect(gatherNotices(fixtures, false).map((p) => p.id)).toEqual(["alpha"]);
    expect(gatherNotices(fixtures, true).map((p) => p.id)).toEqual(["alpha", "beta"]);
    expect(gatherNotices(fixtures, false)[0]?.notice).toBe("Alpha notice\n");

    writePack("gamma", {
      id: "gamma",
      name: "Gamma",
      version: "1.0.0",
      channel: "production",
      licence: "MIT",
      notice: "NOTICE",
    });
    expect(() => gatherNotices(fixtures, false)).toThrow(/NOTICE file NOTICE is missing/);
  });
});

describe("the About page", () => {
  test("links to the notices file at the path the deploy serves it from", () => {
    expect(existsSync(ABOUT)).toBe(true);
    expect(readFileSync(ABOUT, "utf8")).toContain(`href="/${NOTICES_FILE}"`);
  });
});
