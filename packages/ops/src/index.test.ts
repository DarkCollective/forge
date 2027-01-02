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
import * as ops from "./index.js";

describe("the main entry (RECIPES 11.5)", () => {
  test("exports exactly the documented values", () => {
    expect(Object.keys(ops).sort()).toEqual([
      "CATALOGUE_FORMAT",
      "CATALOGUE_WIDE_VOCABS",
      "CHECKS_FORMAT",
      "CHECKS_MAX_BYTES",
      "CONSOLE_VOCABS",
      "HELP_FORMAT",
      "HELP_MAX_BYTES",
      "INTERNAL_VOCABS",
      "PackConflictError",
      "PackInitError",
      "REGEX_LIMITS",
      "SLOT_FAMILIES",
      "SLOT_KINDS",
      "UI_PARAM_TYPES",
      "acceptAnswer",
      "asVariable",
      "assembleRuntime",
      "buildCatalogue",
      "buildChecks",
      "buildHelp",
      "catalogueIssues",
      "catalogueVersionOf",
      "createBundleLoader",
      "createCodeHost",
      "createCompositeProvider",
      "createPackProvider",
      "createVariableSession",
      "execAll",
      "inputHostFor",
      "isCatalogueOp",
      "isRegexPrimitive",
      "loadSaved",
      "loadValue",
      "magicHostFor",
      "markRegexPrimitive",
      "nameProblem",
      "noSuchInputDetail",
      "noSuchInputMessage",
      "noSuchVariableDetail",
      "noSuchVariableMessage",
      "parseAsk",
      "parsePinsCompat",
      "provideAskHost",
      "provideCodeHost",
      "provideInputHost",
      "provideMagicHost",
      "provideVariableHost",
      "saveValue",
      "scanVocab",
      "sourceTags",
      "sourceVocabs",
      "variableHostFor",
    ]);
  });

  test("has no loader: those are in @forge/ops/node and @forge/ops/vite (R24)", () => {
    expect("loadBundleNode" in ops).toBe(false);
    expect("loadBundleVite" in ops).toBe(false);
    expect("createNodeProvider" in ops).toBe(false);
  });

  test("the functions work from the entry", () => {
    expect(ops.scanVocab([], [])).toEqual({ units: [], vocabs: [] });
    expect(ops.execAll("a", "", "bab")).toHaveLength(1);
    expect(ops.isRegexPrimitive("regex:test")).toBe(false);
    expect(ops.REGEX_LIMITS.maxMatches).toBe(100_000);
  });
});
