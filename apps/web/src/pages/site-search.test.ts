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
// The search of the reference site: the index the build writes, the pure search over it and the reader of the packs that
// are turned on. Synthetic data only (nothing is read from dist/), so these run before the build.
import type { Catalogue, CatalogueOp, HelpDoc } from "@forge/ops";
import { describe, expect, test } from "vitest";
import { BODY_MARKER, HEAD_MARKER, buildReferencePages, buildSearchIndex } from "./build.js";
import { readEnabledPacks } from "./enabled-packs.js";
import type { IdbLike } from "./enabled-packs.js";
import {
  RESULT_LIMIT,
  SITE_DEFAULT_SCOPE,
  enabledFromDoc,
  loadSiteScope,
  parseIndex,
  runSearch,
  searchGuides,
} from "./site-search.js";
import type { SearchIndex, SiteGuide } from "./site-search.js";
import { searchOps } from "../ops/search.js";

const op = (vocab: string, name: string, extra: Partial<CatalogueOp> = {}): CatalogueOp =>
  ({
    qname: `${vocab}:${name}`,
    name,
    vocab,
    category: "Test",
    doc: `The ${name} operation.`,
    aliases: [],
    seeAlso: [],
    input: "bytes",
    output: "bytes",
    effect: "( bytes -- bytes )",
    params: [],
    effects: [],
    version: "1",
    hash: Buffer.from(`${vocab}${name}`).toString("hex").padEnd(64, "0"),
    needsHardKill: false,
    ...extra,
  }) as unknown as CatalogueOp;

const cat = (version: string, ops: CatalogueOp[]): Catalogue =>
  ({
    format: 1,
    version,
    vocabs: [...new Set(ops.map((o) => o.vocab))],
    ops,
  }) as unknown as Catalogue;
const helpOf = (version: string, ops: CatalogueOp[]): HelpDoc =>
  ({
    format: 1,
    catalogue: version,
    version: "0",
    ops: ops.map((o) => ({
      qname: o.qname,
      useWhen: `Use ${o.name} when you need it.`,
      links: [],
      inverse: null,
      examples: [],
    })),
  }) as unknown as HelpDoc;

const coreOps = [
  op("hex", "decode", { aliases: ["unhex"] }),
  op("hash", "sha256", { category: null }),
  op("cipher", "caesar"),
];
const machineOps = [op("enigma", "encrypt", { category: "Machines" }), op("bombe", "run")];
const identOps = [op("uuid", "parse", { category: "Identifiers" })];
const core = cat("c1", coreOps);
const coreHelp = helpOf("c1", coreOps);
const packs = [
  // out of id order on purpose: the index sorts them
  {
    id: "identifiers",
    name: "Identifiers",
    catalogue: cat("p1", identOps),
    help: helpOf("p1", identOps),
  },
  {
    id: "machines",
    name: "Cipher machines",
    catalogue: cat("p2", machineOps),
    help: helpOf("p2", machineOps),
  },
];
const index = buildSearchIndex(core, coreHelp, packs);

describe("buildSearchIndex", () => {
  test("lists every op of the core and of the packs given, in qualified-name order", () => {
    expect(index.ops.map((o) => o.qname)).toEqual(
      [...coreOps, ...machineOps, ...identOps].map((o) => o.qname).sort(),
    );
  });

  test("names the packs, in id order, and tags each op with its source", () => {
    expect(index.packs).toEqual([
      { id: "identifiers", name: "Identifiers" },
      { id: "machines", name: "Cipher machines" },
    ]);
    const source = (q: string): string | undefined => index.ops.find((o) => o.qname === q)?.source;
    expect(source("hex:decode")).toBe("core");
    expect(source("enigma:encrypt")).toBe("machines");
    expect(source("uuid:parse")).toBe("identifiers");
  });

  test("an op carries its page, aliases, category and the line the index page shows", () => {
    const hex = index.ops.find((o) => o.qname === "hex:decode");
    expect(hex).toMatchObject({
      name: "decode",
      aliases: ["unhex"],
      category: "Test",
      doc: "Use decode when you need it.",
      path: "/ops/hex/decode/",
    });
    expect(index.ops.find((o) => o.qname === "hash:sha256")?.category).toBeNull();
  });

  test("a pack that is not given (an internal pack) is not in it", () => {
    const only = buildSearchIndex(core, coreHelp, []);
    expect(only.packs).toEqual([]);
    expect(only.ops.length).toBe(coreOps.length);
    expect(only.ops.every((o) => o.source === "core")).toBe(true);
  });

  test("the same input gives the same bytes, and the file reads back as itself", () => {
    const again = buildSearchIndex(core, coreHelp, [...packs].reverse());
    expect(JSON.stringify(again)).toBe(JSON.stringify(index));
    expect(parseIndex(JSON.parse(JSON.stringify(index)))).toEqual(index);
  });

  test("an op with no help gets the index page's fallback line", () => {
    const bare = buildSearchIndex(core, { ...coreHelp, ops: [] } as HelpDoc);
    expect(bare.ops.find((o) => o.qname === "hex:decode")?.doc).toBe("The decode operation.");
  });
});

describe("parseIndex", () => {
  test("rejects anything unexpected", () => {
    expect(parseIndex(null)).toBeNull();
    expect(parseIndex("x")).toBeNull();
    expect(parseIndex({ v: 2, packs: [], ops: [] })).toBeNull();
    expect(parseIndex({ v: 1, packs: [{ id: 1 }], ops: [] })).toBeNull();
    expect(parseIndex({ v: 1, packs: [], ops: [{ qname: "a:b" }] })).toBeNull();
  });

  test("rejects a link that leaves the operation pages", () => {
    const bad = { ...index, ops: [{ ...index.ops[0], path: "https://example.com/" }] };
    expect(parseIndex(bad)).toBeNull();
    const js = { ...index, ops: [{ ...index.ops[0], path: "javascript:alert(1)" }] };
    expect(parseIndex(js)).toBeNull();
  });
});

describe("runSearch", () => {
  const q = (query: string, scope = SITE_DEFAULT_SCOPE, enabled: string[] = []): string[] =>
    runSearch(index, query, scope, enabled).results.map((o) => o.qname);

  test("All packs, the site's default, finds an op of a pack", () => {
    expect(q("enigma")).toEqual(["enigma:encrypt"]);
  });

  test("Turned on is core and the packs that are on", () => {
    expect(q("enigma", { kind: "enabled" })).toEqual([]);
    expect(q("enigma", { kind: "enabled" }, ["machines"])).toEqual(["enigma:encrypt"]);
    expect(q("caesar", { kind: "enabled" })).toEqual(["cipher:caesar"]);
  });

  test("Specific packs searches the chosen sources only", () => {
    const some = (...sources: string[]) => ({ kind: "some", sources }) as const;
    expect(q("enigma", some("core"))).toEqual([]);
    expect(q("enigma", some("machines"))).toEqual(["enigma:encrypt"]);
    expect(q("caesar", some("machines"))).toEqual([]);
    expect(q("caesar", some())).toEqual([]);
  });

  test("a pack: word overrides the scope", () => {
    expect(q("pack:machines enigma", { kind: "enabled" })).toEqual(["enigma:encrypt"]);
    expect(q("enigma pack:identifiers")).toEqual([]);
    const r = runSearch(index, "pack:machines enigma", { kind: "enabled" }, []);
    expect(r.overridden).toBe(true);
  });

  test("a query of only pack: words lists every op of those sources", () => {
    const r = runSearch(index, "pack:identifiers", { kind: "enabled" }, []);
    expect(r.mode).toBe("list");
    expect(r.results.map((o) => o.qname)).toEqual(["uuid:parse"]);
    expect(q("pack:core pack:machines")).toEqual([
      "bombe:run",
      "cipher:caesar",
      "enigma:encrypt",
      "hash:sha256",
      "hex:decode",
    ]);
  });

  test("an unknown pack id covers nothing and is reported", () => {
    const r = runSearch(index, "pack:nope", SITE_DEFAULT_SCOPE, []);
    expect(r.results).toEqual([]);
    expect(r.unknown).toEqual(["nope"]);
  });

  test("an empty query is idle", () => {
    expect(runSearch(index, "  ", SITE_DEFAULT_SCOPE, []).mode).toBe("idle");
  });

  test("ranking is the app's scorer's: the same order as searchOps over the same ops", () => {
    for (const query of ["decode", "hex", "sha", "unhex", "operation"]) {
      expect(q(query)).toEqual(searchOps(index.ops, query).map((o) => o.qname));
    }
    // an alias and a name both match: the name's exact match comes first
    expect(q("run")[0]).toBe("bombe:run");
  });

  test("a text search lists at most RESULT_LIMIT and says when it cut", () => {
    const many: SearchIndex = {
      v: 1,
      packs: [],
      guides: [],
      ops: Array.from({ length: RESULT_LIMIT + 5 }, (_, i) => ({
        qname: `big:op${String(i).padStart(3, "0")}`,
        name: `op${String(i).padStart(3, "0")}`,
        aliases: [],
        category: null,
        doc: "",
        path: `/ops/big/op${i}/`,
        source: "core",
      })),
    };
    const r = runSearch(many, "op", SITE_DEFAULT_SCOPE, []);
    expect(r.results.length).toBe(RESULT_LIMIT);
    expect(r.cut).toBe(true);
  });
});

describe("the scope kept by the site", () => {
  const known = ["identifiers", "machines"];
  test("the default is All packs", () => {
    expect(loadSiteScope(null, known, true)).toEqual({ kind: "all" });
    expect(loadSiteScope("not json", known, true)).toEqual({ kind: "all" });
    expect(loadSiteScope('{"kind":"weird"}', known, true)).toEqual({ kind: "all" });
    expect(loadSiteScope("42", known, true)).toEqual({ kind: "all" });
  });

  test("Turned on is kept only when the browser can say which packs are on", () => {
    expect(loadSiteScope('{"kind":"enabled"}', known, true)).toEqual({ kind: "enabled" });
    expect(loadSiteScope('{"kind":"enabled"}', known, false)).toEqual({ kind: "all" });
  });

  test("a chosen set keeps the ids the build has, core first", () => {
    expect(
      loadSiteScope('{"kind":"some","sources":["machines","gone","core"]}', known, true),
    ).toEqual({
      kind: "some",
      sources: ["core", "machines"],
    });
  });
});

describe("enabledFromDoc", () => {
  const record = (enabled: unknown) => ({
    enabled,
    version: "1",
    granted: { effects: [], csp: {} },
    at: 1,
  });
  const known = ["identifiers", "machines"];

  test("reads the packs whose record says enabled", () => {
    const doc = {
      v: 1,
      packs: { machines: record(true), identifiers: record(false), other: record(true) },
      pending: null,
    };
    expect(enabledFromDoc(doc, known)).toEqual(["machines"]);
  });

  test("missing or garbled data is none on", () => {
    for (const raw of [
      undefined,
      null,
      "x",
      7,
      [],
      {},
      { v: 2, packs: {} },
      { v: 1 },
      { v: 1, packs: [] },
      { v: 1, packs: { machines: null } },
      { v: 1, packs: { machines: record("yes") } },
      { v: 1, packs: { machines: "on" } },
    ]) {
      expect(enabledFromDoc(raw, known), JSON.stringify(raw)).toEqual([]);
    }
  });

  test("a key that is only inherited is not a pack", () => {
    expect(enabledFromDoc({ v: 1, packs: {} }, ["constructor", "toString"])).toEqual([]);
  });
});

// A minimal IndexedDB: enough of open / upgrade / transaction / get for the reader.
interface FakeOptions {
  /** The database's content, or null for a database that does not exist. */
  readonly db: { readonly stores: readonly string[]; readonly kv?: unknown } | null;
  readonly throwOnOpen?: boolean;
  readonly failOpen?: boolean;
}

function fakeFactory(options: FakeOptions): { factory: IdbLike; log: string[] } {
  const log: string[] = [];
  const factory: IdbLike = {
    open() {
      if (options.throwOnOpen) throw new Error("denied");
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        const call = (name: string): void => {
          (req[name] as (() => void) | undefined)?.();
        };
        if (options.failOpen) return call("onerror");
        if (options.db === null) {
          req.transaction = { abort: () => log.push("abort") };
          call("onupgradeneeded");
          return call("onerror");
        }
        const { stores, kv } = options.db;
        req.result = {
          objectStoreNames: { contains: (n: string) => stores.includes(n) },
          close: () => log.push("close"),
          transaction: (store: string, mode: string) => {
            log.push(`tx ${store} ${mode}`);
            return {
              objectStore: () => ({
                get: (key: string) => {
                  log.push(`get ${key}`);
                  const get: Record<string, unknown> = {
                    result: kv === undefined ? undefined : { key, value: kv },
                  };
                  queueMicrotask(() => (get.onsuccess as () => void)());
                  return get;
                },
              }),
            };
          },
        };
        call("onsuccess");
      });
      return req as unknown as IDBOpenDBRequest;
    },
  };
  return { factory, log };
}

describe("readEnabledPacks", () => {
  const known = ["identifiers", "machines"];
  const doc = {
    v: 1,
    packs: { machines: { enabled: true, version: "1", granted: { effects: [], csp: {} }, at: 1 } },
    pending: null,
  };

  test("reads the enabled packs, read-only, and never writes", async () => {
    const { factory, log } = fakeFactory({ db: { stores: ["recipes", "kv"], kv: doc } });
    expect(await readEnabledPacks(factory, known)).toEqual(["machines"]);
    expect(log).toEqual(["tx kv readonly", "get packs", "close"]);
  });

  test("a browser that never ran the app has none on, and the empty database it would create is aborted", async () => {
    const { factory, log } = fakeFactory({ db: null });
    expect(await readEnabledPacks(factory, known)).toEqual([]);
    expect(log).toEqual(["abort"]);
  });

  test("no store, no record or a garbled record is none on", async () => {
    expect(await readEnabledPacks(fakeFactory({ db: { stores: [] } }).factory, known)).toEqual([]);
    expect(await readEnabledPacks(fakeFactory({ db: { stores: ["kv"] } }).factory, known)).toEqual(
      [],
    );
    expect(
      await readEnabledPacks(fakeFactory({ db: { stores: ["kv"], kv: "garbage" } }).factory, known),
    ).toEqual([]);
  });

  test("no IndexedDB, or one that fails or throws, is unknown (null)", async () => {
    expect(await readEnabledPacks(undefined, known)).toBeNull();
    expect(
      await readEnabledPacks(fakeFactory({ db: null, failOpen: true }).factory, known),
    ).toBeNull();
    expect(
      await readEnabledPacks(fakeFactory({ db: null, throwOnOpen: true }).factory, known),
    ).toBeNull();
  });
});

describe("the search box on the pages", () => {
  const template = `<!doctype html><html><head>${HEAD_MARKER}</head><body>${BODY_MARKER}</body></html>`;
  test("every page has one, hidden until the script shows it, with a labelled field and no form", async () => {
    const pages = await buildReferencePages(core, coreHelp, template, packs);
    expect(pages.length).toBe(coreOps.length + machineOps.length + identOps.length + 1);
    for (const page of pages) {
      expect(page.html.match(/role="search"/g)?.length, page.path).toBe(1);
      expect(page.html, page.path).toContain("data-site-search hidden>");
      expect(page.html, page.path).toContain(
        '<label for="site-search-input">Search operations and guides</label>',
      );
      expect(page.html, page.path).toContain('<input id="site-search-input" type="search"');
      expect(page.html, page.path).toContain('role="status" data-site-search-status');
      // the pages' CSP has form-action 'none'
      expect(page.html, page.path).not.toContain("<form");
      expect(page.html, page.path).not.toMatch(/\sstyle=/);
    }
  });
});

describe("guides in the search index (version 2)", () => {
  const guides: SiteGuide[] = [
    {
      path: "/packs/machines/guides/rotor-basics/",
      pack: "machines",
      title: "How do I read a rotor machine?",
      summary: "Follow one message through the wheels.",
      stages: [
        { n: 1, question: "How many wheels turn?" },
        { n: 2, question: "Which Enigma setting was used?" },
      ],
    },
    {
      path: "/packs/identifiers/guides/ids/",
      pack: "identifiers",
      title: "What kind of identifier is this?",
      summary: "Tell a UUID from a ULID.",
      stages: [{ n: 1, question: "Is it a UUID?" }],
    },
  ];
  const withGuides = buildSearchIndex(core, coreHelp, packs, []);
  const idx: SearchIndex = { ...withGuides, guides };
  const found = (q: string, scope = SITE_DEFAULT_SCOPE, enabled: string[] = []) =>
    runSearch(idx, q, scope, enabled).guides.map((g) => g.guide.title);

  test("buildSearchIndex writes version 2 with the guides given, and none when there are none", () => {
    expect(withGuides.v).toBe(2);
    expect(withGuides.guides).toEqual([]);
    expect(JSON.parse(JSON.stringify(withGuides))).toHaveProperty("guides");
  });

  test("parseIndex accepts versions 1 and 2, and a version 1 file has no guides", () => {
    expect(parseIndex({ v: 1, packs: [], ops: [] })).toEqual({
      v: 1,
      packs: [],
      ops: [],
      guides: [],
    });
    expect(parseIndex(JSON.parse(JSON.stringify(idx)))).toEqual(idx);
    expect(parseIndex({ v: 2, packs: [], ops: [] })).toBeNull();
    expect(parseIndex({ v: 3, packs: [], ops: [], guides: [] })).toBeNull();
  });

  test("parseIndex refuses a hostile or malformed guide path, pack or stage", () => {
    const bad = (patch: Partial<SiteGuide> | Record<string, unknown>) =>
      parseIndex({ ...idx, guides: [{ ...guides[0], ...patch }] });
    expect(bad({})).not.toBeNull();
    for (const path of [
      "javascript:alert(1)",
      "https://example.com/packs/machines/guides/x/",
      "//example.com/packs/machines/guides/x/",
      "/packs/machines/guides/x",
      "/packs/machines/guides/x/#stage-1",
      "/packs/machines/guides/../../ops/",
      "/packs/machines/guides/X/",
      "/packs/machines/guides/a/b/",
      "/ops/hex/decode/",
      "/packs/identifiers/guides/x/",
    ]) {
      expect(bad({ path }), path).toBeNull();
    }
    expect(bad({ stages: [{ n: 0, question: "q" }] })).toBeNull();
    expect(bad({ stages: [{ n: 1.5, question: "q" }] })).toBeNull();
    expect(bad({ stages: [{ n: 1, question: 3 }] })).toBeNull();
    expect(bad({ title: 3 })).toBeNull();
  });

  test("every word must occur in the title, summary or a question, case folded", () => {
    expect(found("ROTOR")).toEqual(["How do I read a rotor machine?"]);
    expect(found("wheels message")).toEqual(["How do I read a rotor machine?"]);
    expect(found("rotor uuid")).toEqual([]);
    expect(found("zzz")).toEqual([]);
  });

  test("a stage is listed when its own question holds every word", () => {
    const hit = runSearch(idx, "enigma setting", SITE_DEFAULT_SCOPE, []).guides[0];
    expect(hit?.stages).toEqual([{ n: 2, question: "Which Enigma setting was used?" }]);
    expect(searchGuides(guides, "rotor")[0]?.stages).toEqual([]);
  });

  test("pack: words and the scope filter guides by their pack", () => {
    expect(found("pack:identifiers uuid")).toEqual(["What kind of identifier is this?"]);
    expect(found("pack:machines uuid")).toEqual([]);
    expect(found("pack:machines")).toEqual(["How do I read a rotor machine?"]);
    expect(found("uuid", { kind: "some", sources: ["core"] })).toEqual([]);
    expect(found("uuid", { kind: "enabled" }, ["machines"])).toEqual([]);
    expect(found("uuid", { kind: "enabled" }, ["identifiers"])).toEqual([
      "What kind of identifier is this?",
    ]);
  });

  test("no text and no pack: word is idle and shows no guide", () => {
    expect(runSearch(idx, "  ", SITE_DEFAULT_SCOPE, []).guides).toEqual([]);
  });
});
