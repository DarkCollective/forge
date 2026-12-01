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
import type { PackIndex } from "@forge/recipe";
import { afterEach, describe, expect, test } from "vitest";
import {
  importerPacks,
  loadedImporters,
  probeImporters,
  registerImporterSource,
  removeImporterSource,
  resetImporters,
} from "./importers.js";
import { readPagePack } from "./page-types.js";
import type { PagePack } from "./page-types.js";

const index = (enabled: boolean): PackIndex => ({
  vocabs: new Map([["relix", "relix"]]),
  enabled: new Set(enabled ? ["relix"] : []),
});

const page = (withImporter: boolean): PagePack => ({
  packApi: 1,
  viewers: {},
  helpers: {},
  ...(withImporter
    ? {
        textImporters: {
          t: () => ({
            id: "t",
            title: "Import T",
            accept: ".t",
            formats: ["csv"],
            analyse: () => Promise.resolve({ ok: false as const, message: "no" }),
            build: () => Promise.resolve({ ok: false as const, message: "no" }),
          }),
        },
      }
    : {}),
});

afterEach(resetImporters);

describe("text importers of packs", () => {
  test("the entry point is offered for an enabled pack with a page entry, which is not read to offer it", async () => {
    let reads = 0;
    registerImporterSource("relix", () => {
      reads += 1;
      return Promise.resolve(page(true));
    });
    expect(importerPacks(index(true))).toEqual(["relix"]);
    expect(reads).toBe(0);
    await probeImporters(index(true));
    expect(importerPacks(index(true))).toEqual(["relix"]);
    expect(loadedImporters(index(true)).map((l) => l.importer.id)).toEqual(["t"]);
    // a pack that is off, and no index, offer nothing
    expect(importerPacks(index(false))).toEqual([]);
    expect(importerPacks(null)).toEqual([]);
    removeImporterSource("relix");
    expect(importerPacks(index(true))).toEqual([]);
  });

  test("a pack that is off is not read at all", async () => {
    let reads = 0;
    registerImporterSource("relix", () => {
      reads += 1;
      return Promise.resolve(page(true));
    });
    await probeImporters(index(false));
    await probeImporters(null);
    expect(reads).toBe(0);
  });

  test("a pack with no importer is read once and offers nothing", async () => {
    let reads = 0;
    registerImporterSource("relix", () => {
      reads += 1;
      return Promise.resolve(page(false));
    });
    expect(importerPacks(index(true))).toEqual(["relix"]);
    await probeImporters(index(true));
    await probeImporters(index(true));
    expect(reads).toBe(1);
    // read, and found to hold none: not offered again
    expect(importerPacks(index(true))).toEqual([]);
  });

  test("a page entry that fails to load is tried again by the next probe", async () => {
    let fail = true;
    registerImporterSource("relix", () =>
      fail ? Promise.reject(new Error("no")) : Promise.resolve(page(true)),
    );
    await probeImporters(index(true));
    expect(loadedImporters(index(true))).toEqual([]);
    fail = false;
    await probeImporters(index(true));
    expect(importerPacks(index(true))).toEqual(["relix"]);
  });

  test("the page entry's textImporters must be a map of functions", () => {
    expect(readPagePack({ default: page(true) })).toMatchObject({ packApi: 1 });
    expect(readPagePack({ default: { ...page(false), textImporters: { t: 1 } } })).toMatch(
      /textImporters/,
    );
  });
});
