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
import { describe, expect, test, vi } from "vitest";
import {
  USED_IN_LIMIT,
  USED_IN_URL,
  createUsedInLoader,
  parseUsedIn,
  usedInFor,
} from "./used-in.js";

const good = {
  pack: "cryptanalysis",
  guide: "repeating-key",
  title: "Repeating-key ciphers",
  stage: 4,
  question: "How long is the key?",
};
const file = (entry: unknown, v: unknown = 1) => ({ v, ops: { "cipher:kasiski": [entry] } });
const entriesOf = (raw: unknown) => parseUsedIn(raw)?.get("cipher:kasiski");

describe("parseUsedIn", () => {
  test("builds the path itself from the checked pieces", () => {
    expect(entriesOf(file(good))).toEqual([
      { ...good, path: "/packs/cryptanalysis/guides/repeating-key/#stage-4" },
    ]);
  });

  test("an extra path field is ignored, never used", () => {
    const e = entriesOf(file({ ...good, path: "https://evil.example/", href: "javascript:x" }));
    expect(e?.[0]?.path).toBe("/packs/cryptanalysis/guides/repeating-key/#stage-4");
  });

  test.each([
    ["javascript: pack", { pack: "javascript:alert(1)" }],
    ["../ in the guide", { guide: "../../x" }],
    ["slash in the pack", { pack: "a/b" }],
    ["upper-case pack", { pack: "Crypt" }],
    ["upper-case guide", { guide: "Guide" }],
    ["empty pack", { pack: "" }],
    ["empty guide", { guide: "" }],
    ["leading hyphen", { guide: "-x" }],
    ["very long slug", { guide: "a".repeat(200) }],
    ["stage 0", { stage: 0 }],
    ["negative stage", { stage: -1 }],
    ["fractional stage", { stage: 1.5 }],
    ["string stage", { stage: "4" }],
    ["NaN stage", { stage: Number.NaN }],
    ["huge stage", { stage: 1e9 }],
    ["missing pack", { pack: undefined }],
    ["missing guide", { guide: undefined }],
    ["missing stage", { stage: undefined }],
    ["missing title", { title: undefined }],
    ["missing question", { question: undefined }],
    ["empty title", { title: "  " }],
    ["huge title", { title: "x".repeat(100_000) }],
    ["huge question", { question: "x".repeat(100_000) }],
    ["non-string title", { title: { toString: 1 } }],
  ])("drops an entry with %s", (_name, bad) => {
    expect(parseUsedIn(file({ ...good, ...bad }))?.has("cipher:kasiski")).toBe(false);
  });

  test("keeps the good entries beside a bad one", () => {
    const raw = { v: 1, ops: { "a:b": [{ ...good, stage: 0 }, good, null, 7, "x"] } };
    expect(parseUsedIn(raw)?.get("a:b")).toHaveLength(1);
  });

  test.each([
    ["v 2", file(good, 2)],
    ["v as a string", file(good, "1")],
    ["no v", { ops: {} }],
    ["no ops", { v: 1 }],
    ["ops an array", { v: 1, ops: [] }],
    ["null", null],
    ["an array", []],
    ["a string", "x"],
  ])("refuses the whole file for %s", (_name, raw) => {
    expect(parseUsedIn(raw)).toBeNull();
  });

  test("an op whose list is not a list adds nothing", () => {
    expect(parseUsedIn({ v: 1, ops: { "a:b": "x" } })?.size).toBe(0);
  });
});

describe("usedInFor", () => {
  test("lists at most five, in order, and nothing for an unknown op or no file", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ ...good, stage: i + 1 }));
    const idx = parseUsedIn({ v: 1, ops: { "a:b": many } });
    expect(usedInFor(idx, "a:b").map((e) => e.stage)).toEqual([1, 2, 3, 4, 5]);
    expect(USED_IN_LIMIT).toBe(5);
    expect(usedInFor(idx, "a:c")).toEqual([]);
    expect(usedInFor(null, "a:b")).toEqual([]);
  });
});

describe("the loader", () => {
  const ok = () => new Response(JSON.stringify(file(good)));

  test("has nothing before the file loads", () => {
    const loader = createUsedInLoader(vi.fn(async () => ok()));
    expect(loader.cached()).toBeNull();
  });

  test("fetches once per page, however often it is asked", async () => {
    const f = vi.fn(async () => ok());
    const loader = createUsedInLoader(f as unknown as typeof fetch);
    const [a, b] = await Promise.all([loader.load(), loader.load()]);
    await loader.load();
    expect(f).toHaveBeenCalledTimes(1);
    expect(f).toHaveBeenCalledWith(USED_IN_URL);
    expect(a).toBe(b);
    expect(loader.cached()).toBe(a);
    expect(usedInFor(a, "cipher:kasiski")).toHaveLength(1);
  });

  test("a failed fetch resolves to null, adds nothing and is tried again on the next opening", async () => {
    const f = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(new Response("not json"))
      .mockResolvedValueOnce(new Response(JSON.stringify(file(good, 2))))
      .mockImplementation(async () => ok());
    const loader = createUsedInLoader(f as unknown as typeof fetch);
    for (let i = 0; i < 4; i++) {
      expect(await loader.load()).toBeNull();
      expect(loader.cached()).toBeNull();
    }
    expect(await loader.load()).not.toBeNull();
    await loader.load();
    expect(f).toHaveBeenCalledTimes(5);
  });

  test("a fetch that throws at once is tolerated too", async () => {
    const f = vi.fn(() => {
      throw new Error("blocked");
    });
    const loader = createUsedInLoader(f as unknown as typeof fetch);
    expect(await loader.load()).toBeNull();
    expect(await loader.load()).toBeNull();
    expect(f).toHaveBeenCalledTimes(2);
  });
});
