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
 * The third-party notices of a build (PACKS.md section 2.3 and decision PK24): one text file that gathers the NOTICE of
 * every pack in the build and the licence of the code each pack compiles elsewhere (`externalCode`). Apache-2.0 asks for
 * the notice to travel with the code, and PQ11 answers that the file is published at a public path and linked from the
 * About page. The `forgePacks()` plugin emits it into the page build's output, and it lists the packs of that build only:
 * the production build lists none, the build with internal packs lists every internal pack.
 */
import { existsSync, readFileSync } from "node:fs";
import { cpCompare } from "@forge/lang";
import { discoverPacks } from "./discover.js";

/** The file name in the build output. The deploy copies `dist/` to the bucket root, so it is served at this path. */
export const NOTICES_FILE = "THIRD-PARTY-NOTICES.txt";

/** The licence and version of one piece of code a pack compiles elsewhere (its `externalCode` entry). */
export interface ExternalNotice {
  readonly id: string;
  readonly version: string;
  readonly licence: string;
}

/** One pack of the build, as the notices file lists it. */
export interface NoticePack {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly licence: string;
  /** The text of the pack's NOTICE file, or `undefined` when it has none. */
  readonly notice: string | undefined;
  readonly externalCode: readonly ExternalNotice[];
}

/** The manifest fields the notices read. The generator has validated the manifests already. */
interface NoticeFacts {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly channel: string;
  readonly licence: string;
  readonly notice?: string;
  readonly externalCode?: readonly ExternalNotice[];
}

const RULE = "=".repeat(80);

/** The notices file for `packs`, in the order given. Every line ends with `\n`. */
export function noticesText(packs: readonly NoticePack[]): string {
  const lines: string[] = [
    "Third-party notices for Forge",
    "",
    "This file lists the NOTICE and the licence of every pack in this build, and of each piece of code a pack",
    "compiles elsewhere and loads. It is generated when the site is built, from packs/*/manifest.json and the",
    "NOTICE files of those packs, so it lists exactly the packs in that build.",
  ];
  if (packs.length === 0) {
    lines.push("", "This build includes no packs, so it has no pack notices to list.");
  }
  for (const p of packs) {
    lines.push("", RULE, `Pack: ${p.name} (${p.id}) ${p.version}`, `Licence: ${p.licence}`, "");
    if (p.notice === undefined) {
      lines.push("This pack has no NOTICE file.");
    } else {
      lines.push(p.notice.trimEnd());
    }
    for (const e of p.externalCode) {
      lines.push("", `Externally compiled code: ${e.id} ${e.version}`, `Licence: ${e.licence}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * The packs of `packsDir` that belong to a build, with their NOTICE text: every pack, or with `internal` false every pack
 * but the internal ones (the same selection the bundle makes, PACKS.md section 3.5), sorted by id. A pack whose NOTICE
 * file is missing throws, since the notices would otherwise leave out a licence silently.
 */
export function gatherNotices(packsDir: string, internal: boolean): NoticePack[] {
  const out: NoticePack[] = [];
  for (const { root, raw } of discoverPacks(packsDir).packs) {
    if (typeof raw !== "object" || raw === null) continue;
    const m = raw as NoticeFacts;
    if (!internal && m.channel === "internal") continue;
    let notice: string | undefined;
    if (m.notice !== undefined) {
      const file = `${root}/${m.notice}`;
      if (!existsSync(file)) throw new Error(`${m.id}: the NOTICE file ${m.notice} is missing`);
      notice = readFileSync(file, "utf8");
    }
    out.push({
      id: m.id,
      name: m.name,
      version: m.version,
      licence: m.licence,
      notice,
      externalCode: (m.externalCode ?? []).map((e) => ({
        id: e.id,
        version: e.version,
        licence: e.licence,
      })),
    });
  }
  return out.sort((a, b) => cpCompare(a.id, b.id));
}
