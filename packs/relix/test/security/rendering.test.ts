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
 * R14, RELIX.md sections 11.2 (text shown to the user) and 11.3 (metadata as text), in node. The browser half is
 * `apps/web/e2e/relix-security-packs.spec.ts`, which shows markup in the output pane, "View as Relix" and the import dialog.
 * Here:
 *
 *  - the viewer of `relation`, which a recipe cannot reach in the app (a relation ends as a table), is run over a stand-in
 *    `document` that records every write and refuses the ones that read markup: it must set `textContent` and nothing else;
 *  - no source of the pack, and neither dialog of the app that shows the pack's text, has a way to put a string in as markup;
 *  - the messages of the engine, the shape check and the fragment check are plain strings that keep what they were given;
 *  - the metadata the pack produces has no Markdown in it.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { loadEngine, resetEngineForTests } from "../../src/engine.js";
import { relationKind } from "../../src/kinds/relation/kind.js";
import { makeNode } from "../../src/kinds/relation/node.js";
import { buildNode } from "../../src/prims/relix.js";
import { checkShape } from "../../src/kinds/relix-expr/shape.js";
import { renderRelation, summaryLine } from "../../src/viewer.js";
import { root } from "./harness.js";

const HOSTILE = [
  "<img src=x onerror=alert(1)>",
  "<script>alert(1)</script>",
  '"><svg onload=alert(1)>',
  "&lt;b&gt; &amp; <b>x</b>",
  "javascript:alert(1)",
  "</pre><img src=x>",
];

beforeAll(async () => {
  await loadEngine();
}, 120_000);

afterAll(() => resetEngineForTests());

// ---------------------------------------------------------------------------------------------
// The viewer of `relation`, over a document that records what it is told
// ---------------------------------------------------------------------------------------------

/** An element that keeps what was written to it, and throws on the properties that read markup. */
class FakeNode {
  readonly children: (FakeNode | string)[] = [];
  className = "";
  private text = "";
  shadow: FakeNode | null = null;
  adoptedStyleSheets: unknown[] = [];
  readonly writes: string[] = [];
  constructor(readonly tag: string) {}
  set textContent(v: string) {
    this.text = v;
    this.writes.push(v);
  }
  get textContent(): string {
    return (
      this.text + this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join("")
    );
  }
  set innerHTML(_v: string) {
    throw new Error("innerHTML was written");
  }
  set outerHTML(_v: string) {
    throw new Error("outerHTML was written");
  }
  insertAdjacentHTML(): void {
    throw new Error("insertAdjacentHTML was called");
  }
  setAttribute(name: string): void {
    // a payload in an attribute could be a handler or a URL; the viewer sets none
    throw new Error(`attribute ${name} was set`);
  }
  attachShadow(): FakeNode {
    this.shadow = new FakeNode("#shadow");
    return this.shadow;
  }
  append(...items: (FakeNode | string)[]): void {
    this.children.push(...items);
  }
  all(): FakeNode[] {
    return [this, ...this.children.flatMap((c) => (typeof c === "string" ? [] : c.all()))];
  }
}

function withDocument<T>(use: () => T): T {
  const g = globalThis as unknown as Record<string, unknown>;
  const before = { document: g["document"], CSSStyleSheet: g["CSSStyleSheet"] };
  g["document"] = {
    createElement: (tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => text,
  };
  g["CSSStyleSheet"] = undefined;
  try {
    return use();
  } finally {
    g["document"] = before.document;
    g["CSSStyleSheet"] = before.CSSStyleSheet;
  }
}

describe("the viewer of `relation` writes text and nothing else", () => {
  test.each(HOSTILE)("the query text, a table name and a column name of %s", (payload) => {
    const host = withDocument(() =>
      renderRelation({
        text: `SELECT a = '${payload}' (T)`,
        truncated: true,
        view: {
          text: `SELECT a = '${payload}' (T)`,
          nodes: 2,
          tables: [{ name: payload, rows: 3, columns: [payload, "b"] }],
        },
      } as never),
    ) as unknown as FakeNode;
    const shadow = host.shadow as FakeNode;
    const tags = new Set(shadow.all().map((n) => n.tag));
    // only the elements the viewer makes itself: no `img`, no `script`, nothing from the payload
    expect([...tags].sort()).toEqual(["#shadow", "li", "p", "pre", "span", "ul"]);
    const pre = shadow.all().find((n) => n.tag === "pre") as FakeNode;
    expect(pre.writes).toEqual([`SELECT a = '${payload}' (T)`]);
    const name = shadow.all().find((n) => n.className === "name") as FakeNode;
    expect(name.writes).toEqual([payload]);
    const li = shadow.all().find((n) => n.tag === "li") as FakeNode;
    expect(li.children.some((c) => typeof c === "string" && c.includes(payload))).toBe(true);
  });

  test("a view that is not one is refused, and the summary is a count", () => {
    expect(() =>
      withDocument(() => renderRelation({ text: "x", view: { text: 3 } } as never)),
    ).toThrow("the output carries no relation view");
    expect(summaryLine({ text: "", nodes: 1, tables: [] })).toBe(
      "A query of 1 step over 0 tables. It has not run.",
    );
  });
});

// ---------------------------------------------------------------------------------------------
// The sources
// ---------------------------------------------------------------------------------------------

/** Every `.ts` file under a directory, but the generated and the test ones. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = `${dir}/${name}`;
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
  });
}

describe("no way to put a string in as markup, or to run one", () => {
  const FORBIDDEN =
    /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|unsafeHTML|unsafeSVG|srcdoc|eval|new Function|setTimeout\(\s*["'`])/;

  test("the sources of the pack", () => {
    const files = sources(`${root}/src`);
    expect(files.length).toBeGreaterThan(30);
    for (const file of files) {
      const text = readFileSync(file, "utf8")
        // a comment may name what the code does not do
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(FORBIDDEN.exec(text)?.[0] ?? null, file).toBeNull();
    }
  });

  test("the two dialogs of the app that show the pack's text", () => {
    for (const file of ["forge-fl-dialog.ts", "forge-import-dialog.ts"]) {
      const path = `${root}/../../apps/web/src/recipe/${file}`;
      const text = readFileSync(path, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");
      expect(FORBIDDEN.exec(text)?.[0] ?? null, file).toBeNull();
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The messages
// ---------------------------------------------------------------------------------------------

describe("messages are plain strings that keep what they were given", () => {
  test.each(HOSTILE)("the shape check, the fragment check and the engine, for %s", (payload) => {
    const shape = checkShape(`a = '${payload}`);
    expect(shape.ok).toBe(false);
    expect(typeof (shape as { message: string }).message).toBe("string");
    let thrown: unknown;
    try {
      relationKind.fromText?.(`SELECT \`${payload}\` = (`);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ code: "E_COERCE" });
    const message = (thrown as { message: unknown }).message;
    expect(typeof message).toBe("string");
    // the message is data: no escaping and no markup of its own is added around what was written
    expect(String(message)).not.toMatch(/<(?:b|i|code|a|em|strong)[ >]/);
  });

  test("a clause that is wrong is reported with the clause's text as the engine found it, not rewritten", () => {
    const text = "a > (<img src=x onerror=alert(1)>";
    let thrown: unknown;
    try {
      buildNode("select", [
        { tag: "ext", kind: "relation", v: makeNode({ op: "unit" }) },
        { tag: "ext", kind: "relix-expr", v: { text } },
      ]);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toMatchObject({ code: "E_COERCE" });
    expect(JSON.stringify((thrown as { detail: unknown }).detail)).not.toContain("&lt;");
  });
});

// ---------------------------------------------------------------------------------------------
// The metadata (RELIX.md section 11.3)
// ---------------------------------------------------------------------------------------------

describe("metadata the pack produces is plain text", () => {
  /** Every string of a JSON value. */
  function strings(v: unknown, into: string[] = []): string[] {
    if (typeof v === "string") into.push(v);
    else if (Array.isArray(v)) for (const x of v) strings(x, into);
    else if (typeof v === "object" && v !== null)
      for (const x of Object.values(v)) strings(x, into);
    return into;
  }
  const MARKDOWN = /\*\*|__[^_ ]|\]\(|```|^#{1,6} |^\s*[-*] |^\s*\d+\. |!\[|<\/?[a-z][^>]*>/m;

  test("the operator table has no Markdown, and a `<placeholder>` of its syntax is a plain word", () => {
    const table = JSON.parse(readFileSync(`${root}/gen/operators.json`, "utf8")) as unknown;
    const all = strings(table);
    expect(all.length).toBeGreaterThan(1000);
    // `σ <condition> (R)` is what a syntax line looks like: a bracket that is text, not a tag (and not one to be escaped away)
    const syntax = all.filter((s) => /^[^\s]+ <[a-z ]+>/.test(s));
    expect(syntax.length).toBeGreaterThan(20);
    for (const s of all) {
      const without = s.replace(/<[a-z][a-z ]*>/g, "");
      expect(MARKDOWN.test(without), s).toBe(false);
    }
  });

  test("the help index and the words of the vocabulary have no Markdown", () => {
    const help = strings(JSON.parse(readFileSync(`${root}/gen/help-source.json`, "utf8")));
    for (const s of help) expect(MARKDOWN.test(s), s).toBe(false);
    const doc = readFileSync(`${root}/gen/words.fth`, "utf8")
      .split("\n")
      .filter((l) => /"\s+(doc|use-when|category)\s*$/.test(l));
    expect(doc.length).toBeGreaterThan(20);
    for (const l of doc) expect(MARKDOWN.test(l.replace(/<[a-z][a-z ]*>/g, "")), l).toBe(false);
  });
});
