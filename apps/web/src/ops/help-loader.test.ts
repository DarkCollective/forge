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
import { afterEach, describe, expect, test, vi } from "vitest";
import { fetchPackHelp } from "./help-loader.js";

type Packs = NonNullable<Parameters<typeof fetchPackHelp>[1]>;

const pack = (name: string, help: string): Packs[number] =>
  ({
    vocabularies: [{ name, internal: false }],
    fragments: async () => ({ catalogue: "c.json", help, checks: "k.json" }),
  }) as unknown as Packs[number];

afterEach(() => vi.unstubAllGlobals());

describe("fetchPackHelp", () => {
  test("fetches the help fragment of the pack that owns the vocabulary", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ format: 1 })));
    vi.stubGlobal("fetch", fetchMock);
    const doc = await fetchPackHelp("pk", [pack("other", "o.json"), pack("pk", "/assets/h.json")]);
    expect(doc).toEqual({ format: 1 });
    expect(fetchMock).toHaveBeenCalledWith("/assets/h.json");
  });

  test("a vocabulary no pack owns fetches nothing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchPackHelp("core", [pack("pk", "h.json")])).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("an HTTP error rejects", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    await expect(fetchPackHelp("pk", [pack("pk", "h.json")])).rejects.toThrow("HTTP 404");
  });
});
