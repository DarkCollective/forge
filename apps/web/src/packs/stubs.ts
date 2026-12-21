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
 * The lazy viewer and helper stubs (PACKS.md section 4.5). For every kind of an enabled pack the page registers a stub
 * that knows only the kind's name. The first time the page needs the real viewer or helper the stub imports the pack's
 * page entry, once, and replaces itself. Until then, and after a failure, the value is shown as text.
 */
import { registerViewer, registerViewerLoader, removeViewer } from "../io/viewers.js";
import { registerHelperLoader, removeHelper } from "./helpers.js";
import { readPagePack } from "./page-types.js";
import { registerImporterSource, removeImporterSource } from "./importers.js";
import { registerTextViewSource, removeTextViewSource } from "./text-views.js";
import { registerHelpPageSource, removeHelpPageSource } from "./help-pages.js";
import type { PagePack } from "./page-types.js";

/** What the stubs need of a pack of the build. */
export interface StubPack {
  readonly id: string;
  readonly kinds: readonly {
    readonly name: string;
    readonly viewer: boolean;
    readonly paramHelper: boolean;
    readonly tag?: string;
  }[];
  readonly loadPage: (() => Promise<unknown>) | undefined;
  /** The vocabularies of the pack, for the help pages of their ops. */
  readonly vocabularies: readonly { readonly name: string; readonly internal: boolean }[];
}

export type FailureReporter = (pack: string, message: string) => void;

const pages = new Map<string, Promise<PagePack>>();
const active = new Set<string>();

function pageOf(pack: StubPack): Promise<PagePack> {
  let page = pages.get(pack.id);
  if (page === undefined) {
    const load = pack.loadPage;
    page =
      load === undefined
        ? Promise.reject(new Error("the pack has no page entry"))
        : Promise.resolve()
            .then(load)
            .then((module) => {
              const read = readPagePack(module);
              if (typeof read === "string") throw new Error(read);
              return read;
            });
    pages.set(pack.id, page);
    // A failed import is retried by the next enable; a successful one is kept.
    page.catch(() => pages.delete(pack.id));
  }
  return page;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Registers the stubs of every kind of `pack`. Idempotent. */
export function registerStubs(pack: StubPack, onFailure: FailureReporter): void {
  active.add(pack.id);
  if (pack.loadPage !== undefined) {
    registerTextViewSource(pack.id, () => pageOf(pack));
    registerImporterSource(pack.id, () => pageOf(pack));
    registerHelpPageSource(
      pack.vocabularies.map((v) => v.name),
      () => pageOf(pack),
    );
  }
  for (const kind of pack.kinds) {
    if (kind.viewer) {
      registerViewerLoader(kind.name, async () => {
        try {
          const page = await pageOf(pack);
          if (!active.has(pack.id)) return; // turned off while loading
          const factory = page.viewers[kind.name];
          if (factory === undefined)
            throw new Error(`the page entry has no viewer for ${kind.name}`);
          const viewer = factory();
          if (viewer.kind !== kind.name) throw new Error(`the viewer is for ${viewer.kind}`);
          registerViewer(viewer);
        } catch (e) {
          onFailure(pack.id, messageOf(e));
          throw e;
        }
      });
    }
    if (kind.paramHelper) {
      registerHelperLoader(kind.name, async () => {
        try {
          const page = await pageOf(pack);
          const factory = page.helpers[kind.name];
          if (factory === undefined)
            throw new Error(`the page entry has no helper for ${kind.name}`);
          const helper = factory();
          if (helper.kind !== kind.name) throw new Error(`the helper is for ${helper.kind}`);
          return helper;
        } catch (e) {
          onFailure(pack.id, messageOf(e));
          throw e;
        }
      });
    }
  }
}

/** Removes the stubs and any viewer or helper they loaded (the pack was turned off). */
export function removeStubs(pack: StubPack): void {
  active.delete(pack.id);
  removeTextViewSource(pack.id);
  removeImporterSource(pack.id);
  removeHelpPageSource(pack.vocabularies.map((v) => v.name));
  for (const kind of pack.kinds) {
    removeViewer(kind.name);
    removeHelper(kind.name);
  }
}

/** Forgets the cached page entries. For tests. */
export function resetStubs(): void {
  pages.clear();
  active.clear();
}
