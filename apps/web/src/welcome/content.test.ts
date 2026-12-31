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
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PACKS } from "../packs/registry.generated.js";
import { CALCULATOR_PACKS, WELCOME_MORE, WELCOME_TOPICS } from "./content.js";

const web = fileURLToPath(new URL("../../", import.meta.url));
const links = WELCOME_TOPICS.flatMap((t) => t.links);

describe("the welcome", () => {
  it.each(links)("links to a committed page: $href", ({ href }) => {
    expect(href).toMatch(/^\/((examples|packs)\/.+|calculator)\/$/);
    expect(existsSync(`${web}pages${href}index.html`)).toBe(true);
  });

  it("says the same in the page that is there without JavaScript", () => {
    const page = readFileSync(`${web}index.html`, "utf8").replace(/\s+/g, " ");
    const fallback = /<noscript>(.*?)<\/noscript>/.exec(page)?.[1] ?? "";
    for (const topic of WELCOME_TOPICS) expect(fallback).toContain(topic.title);
    for (const link of WELCOME_MORE) expect(fallback).toContain(`href="${link.href}"`);
  });

  it("opens the calculator with packs that the public build has", () => {
    const ids = PACKS.map((p) => p.id);
    for (const id of CALCULATOR_PACKS) expect(ids).toContain(id);
  });
});
