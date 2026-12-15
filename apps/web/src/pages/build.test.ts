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
import { fileURLToPath } from "node:url";
import { mergeCatalogues } from "@forge/packs";
import { generate } from "../../../../packages/packs/dist/gen/generate.js";
import { decodeShare } from "@forge/recipe";
import type { Catalogue, CatalogueOp, HelpDoc, HelpOp } from "@forge/ops";
import { beforeAll, describe, expect, test } from "vitest";
import {
  BODY_MARKER,
  HEAD_MARKER,
  addToSitemap,
  buildReferencePages,
  fillTemplate,
  pagePackIds,
  withPacks,
} from "./build.js";
import type { ReferencePage, RelixReferenceFile } from "./build.js";
import { planTryIt } from "../ops/try-it.js";
import { h } from "./html.js";
import { opPath } from "./slug.js";

const read = <T>(name: string): T =>
  JSON.parse(
    readFileSync(new URL(`../../../../packages/ops/dist/${name}`, import.meta.url), "utf8"),
  ) as T;
const catalogue = read<Catalogue>("catalogue.json");
const help = read<HelpDoc>("help.json");

const TEMPLATE = `<!doctype html><html><head>${HEAD_MARKER}<link rel="stylesheet" href="/assets/a.css"><script type="module" src="/assets/t.js"></script></head><body>${BODY_MARKER}</body></html>`;

let pages: ReferencePage[] = [];
beforeAll(async () => {
  pages = await buildReferencePages(catalogue, help, TEMPLATE);
}, 60_000);

const hrefs = (html: string): string[] =>
  [...html.matchAll(/<a [^>]*?href="([^"]*)"/g)].map((m) =>
    (m[1] as string).replace(/&amp;/g, "&"),
  );
const count = (html: string, re: RegExp): number => (html.match(re) ?? []).length;

describe("real pages", () => {
  test("one index and one page per op, at the op's URL", () => {
    expect(pages[0]?.path).toBe("/ops/");
    expect(pages.length).toBe(catalogue.ops.length + 1);
    expect(new Set(pages.map((p) => p.path)).size).toBe(pages.length);
    expect(new Set(pages.map((p) => p.file)).size).toBe(pages.length);
    for (const op of catalogue.ops) expect(pages.some((p) => p.path === opPath(op))).toBe(true);
  });

  test("the index lists every op once, with its link and its use-when line", () => {
    const index = pages[0]?.html ?? "";
    for (const op of catalogue.ops) {
      expect(count(index, new RegExp(`<a href="${opPath(op)}">`, "g")), op.qname).toBe(1);
    }
    const withHelp = help.ops.filter((o) => o.useWhen);
    expect(withHelp.length).toBeGreaterThan(400);
    for (const o of withHelp.slice(0, 40)) {
      expect(index).toContain(
        (o.useWhen as string)
          .replace(/&/g, "&amp;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;"),
      );
    }
  });

  test("every internal link of every page resolves to a generated page or an anchor on one", () => {
    const paths = new Set(pages.map((p) => p.path));
    const site = new Set([
      "/",
      "/about/",
      "/examples/",
      "/packs/",
      "/privacy/",
      "/terms/",
      "/security/",
      "/accessibility/",
    ]);
    for (const page of pages) {
      const ids = new Set([...page.html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
      for (const href of hrefs(page.html)) {
        if (href.startsWith("https://")) continue;
        if (href.startsWith("#")) {
          expect(ids.has(href.slice(1)), `${page.path} ${href}`).toBe(true);
        } else if (href.startsWith("/#")) {
          expect(href, page.path).toMatch(
            /^\/#v=1&r=[A-Za-z0-9_-]+(&i=[A-Za-z0-9_-]+&ie=[a-z0-9]+)?$/,
          );
        } else {
          const [path, hash] = href.split("#") as [string, string | undefined];
          expect(
            paths.has(path as string) || site.has(path as string),
            `${page.path} -> ${href}`,
          ).toBe(true);
          if (hash !== undefined && paths.has(path as string)) {
            const target = pages.find((p) => p.path === path)?.html ?? "";
            expect(target.includes(` id="${hash}"`), `${page.path} -> ${href}`).toBe(true);
          }
        }
      }
    }
  });

  test("every page has one h1, a description, a canonical link, a skip link and landmarks, and no inline code", () => {
    for (const p of pages) {
      expect(count(p.html, /<h1[ >]/g), p.path).toBe(1);
      expect(count(p.html, /<meta name="description" content="[^"]+"/g), p.path).toBe(1);
      expect(p.html).toContain(
        `<link rel="canonical" href="https://forge.darkcollective.com${p.path}" />`,
      );
      expect(p.html).toContain('<a class="skip-link" href="#main">');
      expect(count(p.html, /<main[ >]/g)).toBe(1);
      expect(count(p.html, /<header[ >]/g)).toBe(1);
      expect(count(p.html, /<footer[ >]/g)).toBe(1);
      expect(count(p.html, /<script/g), p.path).toBe(1); // the template's theme module only
      expect(p.html).not.toMatch(/ style=| on[a-z]+=|<style|<iframe|<img|javascript:/i);
    }
  });

  test("external links are https, noopener noreferrer, and named as leaving Forge", () => {
    let seen = 0;
    for (const p of pages) {
      for (const m of p.html.matchAll(/<a [^>]*href="(https?:[^"]*)"[^>]*>/g)) {
        if ((m[1] as string).startsWith("https://forge.darkcollective.com")) continue;
        if ((m[1] as string).startsWith("https://github.com/DarkCollective/forge")) continue;
        seen++;
        expect(m[1], p.path).toMatch(/^https:\/\//);
        expect(m[0], p.path).toContain('rel="noopener noreferrer"');
      }
    }
    expect(seen).toBeGreaterThan(100);
  });

  test("the op page has the content the brief names", () => {
    const op = catalogue.ops.find((o) => o.qname === "pbkdf2:derive") as CatalogueOp;
    const page = pages.find((p) => p.path === opPath(op))?.html ?? "";
    for (const text of [
      "pbkdf2:derive",
      "Key derivation",
      "Use this when",
      "Signature",
      "Parameters",
      "Examples",
      "Further reading",
      "RFC 6070 section 2",
      "0c60c80f961f0e71f3a9b524af6012062fe037a6",
      "see also".toLowerCase() === "" ? "" : "See also",
      "Input bytes, output bytes.",
    ]) {
      expect(page, text).toContain(text);
    }
    expect(page).toContain('<a href="/ops/hmac/digest/">');
  });

  test("an Open in Forge link decodes to the example's pipeline and input", async () => {
    const op = catalogue.ops.find((o) => o.qname === "pbkdf2:derive") as CatalogueOp;
    const page = pages.find((p) => p.path === opPath(op))?.html ?? "";
    const link = hrefs(page).find((u) => u.startsWith("/#v=1")) as string;
    const decoded = await decodeShare(link.slice(2), { catalogue });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    const step = decoded.recipe.steps[0] as unknown as {
      op: string;
      params: Record<string, unknown>;
    };
    expect(step.op).toBe("pbkdf2:derive");
    expect(step.params.iterations).toBe(1);
    expect(new TextDecoder().decode(decoded.input)).toBe("password");
  });

  test("a CR LF input is shown with its escapes and a note naming the line breaks (WP 6.18)", () => {
    const op = catalogue.ops.find((o) => o.qname === "csv:to-json") as CatalogueOp;
    const page = pages.find((p) => p.path === opPath(op))?.html ?? "";
    expect(page).toContain("name,age\\r\nAda,36\\r\nAlan,41\\r\n");
    expect(page).toContain("Line breaks: CR LF. Each CR is shown as \\r.");
    // An example without a CR has no such note.
    const b64 =
      pages.find((p) => p.path === opPath({ vocab: "base64", name: "decode" }))?.html ?? "";
    expect(b64).not.toContain("Line breaks:");
  });

  test("an Open in Forge link carries the CR LF input byte for byte and the encoding, but no line ending (WP 6.18)", async () => {
    // Pins the current behaviour. The bytes are exact (the same as Try it bakes) and the share format
    // has no line-ending field, so the app has to infer the tab's line ending when it opens a link.
    // Today it does not (state/actions.ts `loadDocument` leaves the tab's `eol` as it was), so a CR LF
    // example opened from a reference page shows LF where Try it shows CR LF. Reported to the owner:
    // the fix is in state/ or bake/ (infer with `detectEol` there), not in the share format.
    const op = catalogue.ops.find((o) => o.qname === "csv:to-json") as CatalogueOp;
    const entry = help.ops.find((o) => o.qname === "csv:to-json") as HelpOp;
    const index = entry.examples.findIndex((e) => e.input.value.includes("\r\n"));
    expect(index).toBeGreaterThanOrEqual(0);
    const ex = entry.examples[index] as HelpOp["examples"][number];
    const page = pages.find((p) => p.path === opPath(op))?.html ?? "";
    const link = hrefs(page).filter((u) => u.startsWith("/#v=1"))[index] as string;
    const decoded = await decodeShare(link.slice(2), { catalogue });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(Array.from(decoded.input ?? [])).toEqual(
      Array.from(new TextEncoder().encode(ex.input.value)),
    );
    expect(decoded.inputEncoding).toBe("utf8");
    expect(Object.keys(decoded).filter((k) => /eol|line/i.test(k))).toEqual([]);
    // The same plan the dialog uses says CR LF, so the dialog and a link differ only in that setting.
    const plan = planTryIt("csv:to-json", ex);
    expect(plan.ok && plan.eol).toBe("crlf");
  });

  test("every example of the help document has a link, or says why not", () => {
    let linked = 0;
    for (const entry of help.ops) {
      const page =
        pages.find(
          (p) =>
            p.path === opPath(catalogue.ops.find((o) => o.qname === entry.qname) as CatalogueOp),
        )?.html ?? "";
      const n = count(page, />Open in Forge<span/g);
      const missing = count(page, /too large to open from a link/g);
      expect(n + missing, entry.qname).toBe(entry.examples.length);
      linked += n;
    }
    expect(linked).toBeGreaterThan(800);
  });

  test("same input, same bytes", async () => {
    const again = await buildReferencePages(catalogue, help, TEMPLATE);
    expect(again.map((p) => p.html)).toEqual(pages.map((p) => p.html));
  });
});

describe("hostile data", () => {
  const evil = '<script>alert(1)</script>"><img src=x onerror=alert(1)> $& $1 </main>';
  const op = {
    qname: 'v"x:n<b>',
    name: "n<b>",
    vocab: 'v"x',
    category: evil,
    doc: evil,
    aliases: [evil],
    seeAlso: [evil, "pbkdf2:derive"],
    input: "bytes",
    output: "bytes",
    effect: evil,
    params: [
      {
        name: 'p"q',
        type: "choice",
        options: [evil, "ok"],
        default: evil,
        doc: evil,
        index: 1,
        required: false,
        constraint: { pattern: evil },
      },
    ],
    effects: [],
    version: "1",
    hash: "x",
    needsHardKill: false,
  } as unknown as CatalogueOp;
  const entry: HelpOp = {
    qname: op.qname,
    useWhen: evil,
    links: [
      { url: 'https://example.com/?a=1&b="><script>', label: evil },
      { url: "javascript:alert(1)", label: "bad" },
      { url: "http://insecure.example/", label: "bad" },
    ],
    inverse: evil,
    optionDocs: { 'p"q': { [evil]: evil } },
    examples: [
      {
        title: evil,
        note: evil,
        ref: evil,
        params: { 'p"q': evil, n: { value: evil, enc: "utf8" } },
        input: { value: evil + "\u202e\u0000", enc: "utf8" },
        expect: { value: evil, enc: "utf8" },
      },
      {
        title: "err",
        note: null,
        ref: null,
        params: {},
        input: { value: "", enc: "utf8" },
        expect: { error: evil },
      },
      {
        title: "json",
        note: null,
        ref: null,
        params: {},
        input: { value: "", enc: "utf8" },
        expect: { json: [evil] },
      },
    ],
  };

  test("nothing hostile becomes markup, in any page", async () => {
    const cat = { ...catalogue, ops: [op] } as Catalogue;
    const doc = { ...help, ops: [entry] } as HelpDoc;
    const out = await buildReferencePages(cat, doc, TEMPLATE);
    expect(out.length).toBe(2);
    for (const p of out) {
      const body = p.html.slice(p.html.indexOf("<body>"));
      expect(body, p.path).not.toMatch(/<script|<img|<\/main>.*<\/main>/s);
      expect(p.html, p.path).not.toContain("alert(1)</script>");
      expect(p.html, p.path).not.toContain("<img");
      expect(count(p.html, /<script/g), p.path).toBe(1);
      expect(count(p.html, /<main[ >]/g), p.path).toBe(1);
      expect(count(p.html, /<h1[ >]/g), p.path).toBe(1);
      expect(p.html, p.path).not.toContain("javascript:");
      expect(p.html, p.path).not.toContain("http://insecure");
    }
    const page = out[1]?.html ?? "";
    expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(page).toContain("$&amp; $1");
    expect(page).toContain("\\u202e");
    expect(page).toContain('href="https://example.com/?a=1&amp;b=%22%3E%3Cscript%3E"');
    expect(out[1]?.path).toBe("/ops/v_22_x/n_3c_b_3e_/");
    expect(out[1]?.path).toMatch(/^[a-z0-9/_-]+$/);
  });
});

describe("template and sitemap", () => {
  const parts = {
    title: "T",
    description: 'D "q" $&',
    canonical: "https://x/",
    body: h`<p>${"$& $1 $`"}</p>`,
  };

  test("fillTemplate puts text in literally and escapes the metadata", () => {
    const out = fillTemplate(TEMPLATE, parts);
    expect(out).toContain('content="D &quot;q&quot; $&amp;"');
    expect(out).toContain("<p>$&amp; $1 $&#96;</p>");
  });

  test("fillTemplate demands each marker exactly once", () => {
    expect(() => fillTemplate("<head></head>" + BODY_MARKER, parts)).toThrow(/exactly once/);
    expect(() => fillTemplate(TEMPLATE + BODY_MARKER, parts)).toThrow(/exactly once/);
  });

  test("the sitemap keeps its entries and gains the pages", () => {
    const base =
      '<?xml version="1.0"?>\n<urlset>\n  <url>\n    <loc>https://forge.darkcollective.com/about/</loc>\n  </url>\n</urlset>\n';
    const out = addToSitemap(base, pages);
    expect(out.startsWith(base.slice(0, base.indexOf("</urlset>")))).toBe(true);
    expect(out).toContain("<loc>https://forge.darkcollective.com/about/</loc>");
    expect(out).toContain("<loc>https://forge.darkcollective.com/ops/</loc>");
    expect(out).toContain("<loc>https://forge.darkcollective.com/ops/pbkdf2/derive/</loc>");
    expect(count(out, /<loc>/g)).toBe(1 + pages.length);
    expect(out.trimEnd().endsWith("</urlset>")).toBe(true);
  });
});

// The pack's fragments are made here, by the generator `npm run packs:gen` runs, so that this test needs no
// `npm run build` (CI runs the tests before it).
const packRead = <T>(name: string): T =>
  JSON.parse(
    readFileSync(new URL(`../../../../packs/relix/${name}`, import.meta.url), "utf8"),
  ) as T;
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url)).replace(/\/$/, "");
const generated = await generate({ repoRoot, corePinsRoot: `${repoRoot}/packages/ops` });
const relixFragment = generated.fragments.find((f) => f.id === "relix");
if (relixFragment === undefined) {
  throw new Error(`no relix fragment: ${JSON.stringify(generated.problems)}`);
}
const packCatalogue = JSON.parse(relixFragment.catalogue) as Catalogue;
const packHelp = JSON.parse(relixFragment.help) as HelpDoc;

// The Relix pack's pages (xl1): built from the pack's own catalogue and help fragments, with the Relix reference section.
describe("the Relix pack's pages", () => {
  const reference = packRead<RelixReferenceFile>("gen/relix-reference.json");
  let all: ReferencePage[] = [];
  beforeAll(async () => {
    all = await buildReferencePages(catalogue, help, TEMPLATE, [
      { id: "relix", name: "Relix", catalogue: packCatalogue, help: packHelp, reference },
    ]);
  }, 120_000);
  const pageOf = (op: Pick<CatalogueOp, "vocab" | "name">): string =>
    all.find((p) => p.path === opPath(op))?.html ?? "";

  test("every relix word has a page and is in the index and the sitemap", () => {
    expect(all.length).toBe(catalogue.ops.length + packCatalogue.ops.length + 1);
    const index = all[0]?.html ?? "";
    const sitemap = addToSitemap("<urlset>\n</urlset>\n", all);
    for (const op of packCatalogue.ops) {
      expect(pageOf(op), op.qname).toContain("<h1>");
      expect(index).toContain(`<a href="${opPath(op)}">`);
      expect(sitemap).toContain(`<loc>https://forge.darkcollective.com${opPath(op)}</loc>`);
    }
    expect(index).toContain('id="relix-rows"');
  });

  test("a core page is the same with and without the pack", () => {
    const core = catalogue.ops.find((o) => o.qname === "fl:hex.encode") ?? catalogue.ops[0];
    expect(core).toBeDefined();
    expect(pageOf(core as CatalogueOp)).toBe(
      pages.find((p) => p.path === opPath(core as CatalogueOp))?.html,
    );
  });

  test("a word with a reference page has the Relix reference section, with the link, the host and the version", () => {
    const html = pageOf({ vocab: "relix", name: "rolling" });
    expect(html).toContain('<h2 id="relix-reference">Relix reference</h2>');
    expect(html).toContain(
      '<a href="https://relix.darkcollective.com/reference/operators/rolling.html" rel="noopener noreferrer">',
    );
    expect(html).toContain("(external site: relix.darkcollective.com)");
    expect(html).toContain(`${reference.source.name} ${reference.source.version}`);
    expect(count(html, /<h1[ >]/g)).toBe(1);
  });

  test("every link follows the formula, a word with two pages has two, and a word with none has no section", () => {
    expect(count(pageOf({ vocab: "relix", name: "window" }), /href="https:\/\/relix\./g)).toBe(2);
    let linked = 0;
    for (const op of packCatalogue.ops) {
      const keys = reference.words[op.name] ?? [];
      const out = pageOf(op);
      expect(count(out, /href="https:\/\/relix\.darkcollective\.com\//g), op.qname).toBe(
        keys.length,
      );
      expect(out.includes('id="relix-reference"'), op.qname).toBe(keys.length > 0);
      if (keys.length === 0) expect(out, op.qname).not.toContain("relix.darkcollective.com");
      for (const key of keys) {
        expect(out).toContain(
          `href="https://relix.darkcollective.com/reference/${key.slice(0, -3)}.html"`,
        );
      }
      if (keys.length > 0) linked++;
    }
    expect(linked).toBe(Object.keys(reference.words).length);
    for (const name of ["run", "from", "input", ">text"]) {
      expect(pageOf({ vocab: "relix", name }), name).not.toContain("relix-reference");
    }
  });

  test("the examples carry an Open in Forge link that decodes against the merged catalogue", async () => {
    const merged = { ...mergeCatalogues(catalogue, [packCatalogue]), version: catalogue.version };
    let links = 0;
    let examples = 0;
    for (const entry of packHelp.ops) {
      const html = pageOf({ vocab: "relix", name: entry.qname.slice("relix:".length) });
      const found = [...html.matchAll(/href="\/#([^"]+)"/g)].map((m) =>
        (m[1] as string).replace(/&amp;/g, "&"),
      );
      examples += entry.examples.length;
      expect(found.length, entry.qname).toBe(entry.examples.length);
      for (const fragment of found) {
        const decoded = await decodeShare(fragment, { catalogue: merged, pins: "strict" });
        expect(decoded.ok, entry.qname).toBe(true);
        links++;
      }
    }
    expect(links).toBe(examples);
    expect(links).toBeGreaterThan(40);
  });

  test("the pages stay plain: one script, no inline code", () => {
    for (const p of all.filter((x) => x.path.startsWith("/ops/relix/"))) {
      expect(count(p.html, /<script/g), p.path).toBe(1);
      expect(p.html).not.toMatch(/ style=| on[a-z]+=|<style|<iframe|<img|javascript:/i);
      expect(count(p.html, /<main[ >]/g)).toBe(1);
    }
  });

  test("a pack whose help was built for another catalogue is refused", async () => {
    await expect(
      buildReferencePages(catalogue, help, TEMPLATE, [
        {
          id: "relix",
          name: "Relix",
          catalogue: packCatalogue,
          help: { ...packHelp, catalogue: "0000000000000000" },
        },
      ]),
    ).rejects.toThrow(/rebuild the pack/);
  });
});

// The optional packs' pages, with fake packs (no dist needed). The core is empty here, so the pages are the pack's own.
describe("optional packs", () => {
  const packOp = (name: string): CatalogueOp =>
    ({
      qname: `fakemachine:${name}`,
      name,
      vocab: "fakemachine",
      category: "Fake machines",
      doc: `The ${name} operation of a fake machine.`,
      aliases: [],
      seeAlso: [],
      input: "bytes",
      output: "bytes",
      effect: "( bytes -- bytes )",
      params: [],
      effects: [],
      version: "1",
      // a pin is 64 lower-case hex digits
      hash: Buffer.from(name).toString("hex").padEnd(64, "0"),
      needsHardKill: false,
    }) as unknown as CatalogueOp;
  const example = {
    title: "Round trip",
    note: null,
    ref: null,
    params: {},
    input: { value: "abc", enc: "utf8" },
    expect: { value: "abc", enc: "utf8" },
  };
  const ops = [packOp("enigma"), packOp("bombe")];
  const packCatalogue = {
    format: 1,
    version: "pk-test-1",
    vocabs: ["fakemachine"],
    ops,
  } as unknown as Catalogue;
  const packHelp = {
    format: help.format,
    catalogue: "pk-test-1",
    version: "0",
    ops: ops.map((o) => ({
      qname: o.qname,
      useWhen: null,
      links: [],
      inverse: null,
      examples: [example],
    })),
  } as unknown as HelpDoc;
  const emptyCore = { ...catalogue, ops: [] } as Catalogue;
  const emptyHelp = { ...help, ops: [] } as HelpDoc;
  const fakePack = { id: "fake", name: "Fake machines", catalogue: packCatalogue, help: packHelp };
  let withFake: ReferencePage[] = [];
  beforeAll(async () => {
    withFake = await buildReferencePages(emptyCore, emptyHelp, TEMPLATE, [fakePack]);
  }, 60_000);

  test("a pack op page says it is part of an optional pack, named by its manifest name, and that it is off", () => {
    const page = withFake.find((p) => p.path === opPath(ops[0] as CatalogueOp))?.html ?? "";
    expect(page).toContain("This operation is part of the optional Fake machines pack");
    expect(page).toContain("(<code>fake</code>)");
    expect(page).toContain("The pack is off until you turn it on in Forge.");
    expect(count(page, /class="pack-notice"/g)).toBe(1);
  });

  test("the pack's open links are the normal recipe links, and each decodes to the pack op", async () => {
    const page = withFake.find((p) => p.path === opPath(ops[0] as CatalogueOp))?.html ?? "";
    const link = hrefs(page).find((u) => u.startsWith("/#v=1")) as string;
    expect(link).toBeDefined();
    const { catalogue: merged } = withPacks(emptyCore, emptyHelp, [fakePack]);
    const decoded = await decodeShare(link.slice(2), { catalogue: merged });
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect((decoded.recipe.steps[0] as unknown as { op: string }).op).toBe("fakemachine:enigma");
  });

  test("the index marks each pack op with its pack, as text, and adds no link", () => {
    const index = withFake[0]?.html ?? "";
    expect(count(index, /<span class="value-meta">pack: Fake machines<\/span>/g)).toBe(2);
    expect(count(index, /<a href="\/ops\/fakemachine\//g)).toBe(2);
    expect(index).toContain(
      '<p class="value-meta">An operation marked "pack" is part of an optional pack.',
    );
  });

  test("a core op has no pack notice and no marker", async () => {
    const core = await buildReferencePages(
      { ...emptyCore, ops: [packOp("plain")] } as Catalogue,
      { ...emptyHelp, ops: [] } as HelpDoc,
      TEMPLATE,
    );
    expect(core.some((p) => p.html.includes("pack-notice"))).toBe(false);
    expect(core[0]?.html ?? "").not.toContain("pack: ");
  });

  test("an internal pack gets no pages: only the stable packs of the build are named", () => {
    expect(
      pagePackIds([
        { id: "demo", channel: "internal" },
        { id: "machines", channel: "stable" },
        { id: "binfmt", channel: "stable" },
      ]),
    ).toEqual(["binfmt", "machines"]);
    const paths = withFake.map((p) => p.path);
    expect(paths.some((p) => p.includes("demo"))).toBe(false);
    expect(paths.length).toBe(ops.length + 1);
  });
});
