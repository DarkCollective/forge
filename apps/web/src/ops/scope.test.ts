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
import { describe, expect, test } from "vitest";
import {
  CORE,
  DEFAULT_SCOPE,
  filterBySources,
  offPackNote,
  offSources,
  parseQuery,
  sanitiseScope,
  scopeLabel,
  sourcesFor,
  toggleSource,
} from "./scope.js";

const KNOWN = ["machines", "stego", "binfmt"];

describe("parseQuery", () => {
  test("no pack word leaves the text alone", () => {
    expect(parseQuery("rotor  wiring", KNOWN)).toEqual({
      text: "rotor wiring",
      sources: [],
      unknown: [],
    });
  });
  test("one pack word is removed from the text", () => {
    expect(parseQuery("pack:machines rotor", KNOWN)).toEqual({
      text: "rotor",
      sources: ["machines"],
      unknown: [],
    });
  });
  test("several, in any place, once each, any case", () => {
    const p = parseQuery("rotor PACK:Machines pack:stego pack:machines x", KNOWN);
    expect(p.text).toBe("rotor x");
    expect(p.sources).toEqual(["machines", "stego"]);
  });
  test("pack:core names core and is not unknown", () => {
    expect(parseQuery("pack:core hex", KNOWN)).toEqual({
      text: "hex",
      sources: [CORE],
      unknown: [],
    });
  });
  test("an unknown id is kept as a source and listed", () => {
    expect(parseQuery("pack:nope abc", KNOWN)).toEqual({
      text: "abc",
      sources: ["nope"],
      unknown: ["nope"],
    });
  });
  test("a bare pack: is ordinary text", () => {
    expect(parseQuery("pack: abc", KNOWN).text).toBe("pack: abc");
  });
});

describe("sourcesFor", () => {
  const none = { sources: [] as string[] };
  test("default is core and the enabled packs", () => {
    expect([...sourcesFor(DEFAULT_SCOPE, none, ["stego"], KNOWN)].sort()).toEqual([
      "core",
      "stego",
    ]);
  });
  test("all is core and every pack", () => {
    expect(sourcesFor({ kind: "all" }, none, [], KNOWN).size).toBe(4);
  });
  test("a chosen set is exactly that", () => {
    expect([...sourcesFor({ kind: "some", sources: ["machines"] }, none, [], KNOWN)]).toEqual([
      "machines",
    ]);
  });
  test("pack words win over the scope", () => {
    expect([...sourcesFor({ kind: "all" }, { sources: ["stego"] }, [], KNOWN)]).toEqual(["stego"]);
  });
});

describe("filtering", () => {
  test("filterBySources keeps order and drops other sources", () => {
    const items = [
      { op: 1, source: "core" },
      { op: 2, source: "machines" },
      { op: 3, source: "stego" },
    ];
    expect(filterBySources(items, new Set(["core", "stego"])).map((i) => i.op)).toEqual([1, 3]);
  });
  test("offSources lists the packs in scope that are not on", () => {
    expect(offSources(new Set(["core", "machines", "stego"]), ["stego"], KNOWN)).toEqual([
      "machines",
    ]);
    expect(offSources(new Set(["core"]), [], KNOWN)).toEqual([]);
  });
});

describe("choice and labels", () => {
  const name = (id: string): string => id.toUpperCase();
  test("toggleSource adds and removes, in build order", () => {
    let s = toggleSource(DEFAULT_SCOPE, "stego", KNOWN);
    s = toggleSource(s, "machines", KNOWN);
    expect(s).toEqual({ kind: "some", sources: ["machines", "stego"] });
    s = toggleSource(s, CORE, KNOWN);
    expect(s).toEqual({ kind: "some", sources: ["core", "machines", "stego"] });
    s = toggleSource(s, CORE, KNOWN);
    expect(toggleSource(s, "stego", KNOWN)).toEqual({ kind: "some", sources: ["machines"] });
  });
  test("labels", () => {
    expect(scopeLabel(DEFAULT_SCOPE, name)).toBe("Turned on");
    expect(scopeLabel({ kind: "all" }, name)).toBe("All packs");
    expect(scopeLabel({ kind: "some", sources: ["core", "stego"] }, name)).toBe("Core, STEGO");
    expect(scopeLabel({ kind: "some", sources: ["core", "stego", "binfmt"] }, name)).toBe(
      "3 sources",
    );
    expect(scopeLabel({ kind: "some", sources: [] }, name)).toBe("Nothing chosen");
    expect(offPackNote("Machines")).toBe("in the Machines pack");
  });
  test("sanitiseScope falls back to the default", () => {
    expect(sanitiseScope(null, KNOWN)).toEqual(DEFAULT_SCOPE);
    expect(sanitiseScope({ kind: "x" }, KNOWN)).toEqual(DEFAULT_SCOPE);
    expect(sanitiseScope({ kind: "all" }, KNOWN)).toEqual({ kind: "all" });
    expect(sanitiseScope({ kind: "some", sources: ["stego", "gone", 3] }, KNOWN)).toEqual({
      kind: "some",
      sources: ["stego"],
    });
  });
});
