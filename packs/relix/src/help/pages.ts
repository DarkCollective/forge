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
 * The reference pages of the `relix:` words, for the help dialog (RELIX.md section 10.2, WP R10). The text is the Relix
 * reference as `gen/relix-reference.json` holds it, split into the reference's own sections; nothing is rewritten.
 *
 * Where it loads. The file is about 400 kB and the dialog needs it only when a Relix word's help is opened, so it is not part
 * of any chunk: `files.ts` names it by URL, which makes the bundler emit it as an asset, and fetches it on the first request.
 * The page chunk and the pack's budget (manifest `budget.page`) do not count it.
 */
import { fetchReference } from "../files.js";
import type { HelpPage, HelpPageSource, HelpPages } from "@forge/packs/page";

/** The parts of `relix-reference.json` the dialog reads. */
export interface ReferenceFile {
  readonly format: 1;
  readonly source: { readonly name: string; readonly version: string; readonly commit: string };
  readonly words: Readonly<Record<string, readonly string[]>>;
  readonly pages: Readonly<
    Record<
      string,
      { readonly sections: readonly { readonly name: string; readonly text: string }[] }
    >
  >;
}

function isObject(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

/** The file as a `ReferenceFile`, or an error text. */
export function readReference(raw: unknown): ReferenceFile | string {
  if (!isObject(raw) || raw.format !== 1) return "the reference file has an unexpected format";
  const source = raw.source;
  if (
    !isObject(source) ||
    typeof source.name !== "string" ||
    typeof source.version !== "string" ||
    typeof source.commit !== "string"
  ) {
    return "the reference file does not say where its text is from";
  }
  if (!isObject(raw.words) || !isObject(raw.pages)) return "the reference file has no pages";
  return raw as unknown as ReferenceFile;
}

/** The line under a page: the reference, its version and commit, and its licence. */
export function attributionOf(file: ReferenceFile): string {
  return `The Relix reference, from ${file.source.name} ${file.source.version} (${file.source.commit.slice(0, 7)}). Apache-2.0, Copyright 2026 Darkcollective, LLC.`;
}

/**
 * The page source of the `relix` vocabulary. `load` reads the file (the default fetches the asset); it is called on the first
 * request, once, and a failure is not kept, so the next request tries again.
 */
export function createHelpPages(load: () => Promise<unknown> = fetchReference): HelpPageSource {
  let file: Promise<ReferenceFile> | null = null;
  const reference = (): Promise<ReferenceFile> => {
    if (file === null) {
      const pending = load().then((raw) => {
        const read = readReference(raw);
        if (typeof read === "string") throw new Error(read);
        return read;
      });
      pending.catch(() => {
        file = null;
      });
      file = pending;
    }
    return file;
  };
  return {
    async pages(qname: string): Promise<HelpPages> {
      const f = await reference();
      const word = qname.slice(qname.indexOf(":") + 1);
      const pages: HelpPage[] = [];
      for (const key of f.words[word] ?? []) {
        const page = f.pages[key];
        if (page !== undefined) pages.push({ key, sections: page.sections });
      }
      return { attribution: attributionOf(f), pages };
    },
  };
}
