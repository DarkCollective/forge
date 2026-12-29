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
 * The page side of the pack contract (PACKS.md section 4.5) is defined once, in `@forge/packs/page`, which the packs
 * import too. This module re-exports it for the app and adds the app's own check of an imported page entry.
 */
import { PAGE_PACK_API } from "@forge/packs/page";
import type { PagePack } from "@forge/packs/page";

export { PAGE_PACK_API };
export type {
  ViewerFactory,
  HelperColumn,
  HelperInput,
  HelperContext,
  HelperCompletion,
  CheckResult,
  GridData,
  GridIssue,
  GridRead,
  GridFormat,
  ParamHelper,
  ParamHelperFactory,
  TextViewOption,
  TextViewRequest,
  TextViewAnswer,
  TextViewNote,
  TextViewResult,
  TextView,
  TextViewFactory,
  ImportRefused,
  ImportName,
  ImportQuery,
  ImportAnalysis,
  ImportBinding,
  ImportResult,
  ImportExtView,
  TextImporter,
  TextImporterFactory,
  HelpPageSection,
  HelpPage,
  HelpPages,
  HelpPageSource,
  HelpPageSourceFactory,
  PagePack,
} from "@forge/packs/page";

function isFactoryMap(x: unknown): x is Readonly<Record<string, () => unknown>> {
  return (
    typeof x === "object" &&
    x !== null &&
    Object.values(x as Record<string, unknown>).every((f) => typeof f === "function")
  );
}

/** The default export of an imported page entry, or an error text. A module is code the build made, but it is checked. */
export function readPagePack(module: unknown): PagePack | string {
  const pack = (module as { default?: unknown } | null)?.default;
  if (typeof pack !== "object" || pack === null) return "the page entry has no default export";
  const p = pack as Record<string, unknown>;
  if (p.packApi !== PAGE_PACK_API) return `the page entry is for pack API ${String(p.packApi)}`;
  if (!isFactoryMap(p.viewers) || !isFactoryMap(p.helpers)) {
    return "the page entry's viewers and helpers must be maps of functions";
  }
  if (p.textViews !== undefined && !isFactoryMap(p.textViews)) {
    return "the page entry's textViews must be a map of functions";
  }
  if (p.textImporters !== undefined && !isFactoryMap(p.textImporters)) {
    return "the page entry's textImporters must be a map of functions";
  }
  if (p.helpPages !== undefined && !isFactoryMap(p.helpPages)) {
    return "the page entry's helpPages must be a map of functions";
  }
  return pack as PagePack;
}
