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
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createMemoryDatabase, setKv } from "../persist/db.js";
import {
  KV_NUMBER_FORMAT,
  STANDARD_FORMAT,
  asNumberFormat,
  createFormatStore,
  describeFormat,
  formatCommand,
  showNumbers,
} from "./format-setting.js";

const code = (path: string): string => {
  const text = readFileSync(new URL(path, import.meta.url), "utf8");
  return text.slice(text.indexOf("export const NUMBER_STYLES"));
};

describe("number styles", () => {
  it("are written by the code of the math pack", () => {
    const pack = code("../../../../packs/math/src/kernel/numformat.ts");
    expect(pack.length).toBeGreaterThan(1000);
    expect(code("./number-format.ts")).toBe(pack);
  });

  it("change what a value looks like, not a text or an exact number", () => {
    const eng = { style: "engineering", digits: 3 } as const;
    expect(showNumbers("4499999.999999999[Pa]", eng)).toBe("4.500e6[Pa]");
    expect(showNumbers('"4499999.999999999"', eng)).toBe('"4499999.999999999"');
    expect(showNumbers("22/7", eng)).toBe("22/7");
    expect(showNumbers("sqrt(2)", eng)).toBe("sqrt(2)");
  });

  it("are chosen by commands", () => {
    expect(formatCommand(".fix", "3")).toEqual({ style: "fixed", digits: 3 });
    expect(formatCommand(".eng", "")).toEqual({ style: "engineering", digits: 3 });
    expect(formatCommand(".std", "")).toEqual(STANDARD_FORMAT);
    expect(formatCommand(".std", "3")).toBe(".std takes no digits");
    for (const args of ["21", "-1", "x", "1.5"])
      expect(formatCommand(".sci", args)).toMatch(/^write \.sci and 0 to 20 digits/);
    expect(describeFormat({ style: "significant", digits: 1 })).toBe("1 significant digit");
    expect(describeFormat({ style: "fixed", digits: 2 })).toBe("fixed, 2 digits after the point");
  });

  it("are kept, and a damaged row is the standard style", async () => {
    const db = createMemoryDatabase();
    const store = createFormatStore(() => Promise.resolve(db));
    expect(await store.load()).toEqual(STANDARD_FORMAT);
    await store.save({ style: "scientific", digits: 5 });
    expect(await store.load()).toEqual({ style: "scientific", digits: 5 });
    for (const bad of [
      "fixed",
      null,
      { style: "roman", digits: 2 },
      { style: "fixed", digits: 99 },
    ]) {
      expect(asNumberFormat(bad)).toBeUndefined();
      await setKv(db, KV_NUMBER_FORMAT, bad);
      expect(await store.load()).toEqual(STANDARD_FORMAT);
    }
  });
});
