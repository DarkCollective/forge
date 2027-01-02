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

// @forge/ops main entry: no node:fs and no import.meta.glob. The loaders are `@forge/ops/node`
// and `@forge/ops/vite` (RECIPES.md R10, R24).
export type * from "./types.js";
export {
  CATALOGUE_FORMAT,
  CATALOGUE_WIDE_VOCABS,
  CHECKS_FORMAT,
  CHECKS_MAX_BYTES,
  HELP_FORMAT,
  HELP_MAX_BYTES,
  INTERNAL_VOCABS,
  SLOT_FAMILIES,
  SLOT_KINDS,
  UI_PARAM_TYPES,
} from "./types.js";
export { scanVocab, sourceTags, sourceVocabs } from "./scan.js";
export { assembleRuntime, createBundleLoader, createCompositeProvider } from "./bundle.js";
export { PackConflictError, PackInitError, createPackProvider } from "./packs.js";
export type {
  ExtCheckAnswer,
  ExtCheckInput,
  ExtCheckRequest,
  ExtCountAnswer,
  ExtCountContext,
  ExtCountRequest,
  ExtViewAnswer,
  ExtViewNote,
  ExtViewRequest,
  StepOutputContext,
} from "./packs.js";
export type { BakeContext, PackInitReason, WorkerPack, WorkerPackHost } from "./packs.js";
export {
  buildCatalogue,
  catalogueIssues,
  catalogueVersionOf,
  isCatalogueOp,
  parsePinsCompat,
} from "./catalogue.js";
export { buildHelp } from "./help.js";
export { buildChecks } from "./checks-doc.js";
export { REGEX_LIMITS, execAll, isRegexPrimitive, markRegexPrimitive } from "./regex-engine.js";
export { magicHostFor, provideMagicHost } from "./magic-host.js";
export type {
  MagicHost,
  MagicHostCandidate,
  MagicHostReport,
  MagicHostRequest,
} from "./magic-host.js";
export {
  inputHostFor,
  noSuchInputDetail,
  noSuchInputMessage,
  provideInputHost,
} from "./input-host.js";
export type { InputHost } from "./input-host.js";
export {
  noSuchVariableDetail,
  noSuchVariableMessage,
  provideVariableHost,
  variableHostFor,
} from "./variable-host.js";
export type { VariableHost } from "./variable-host.js";
export { acceptAnswer, parseAsk } from "./ask-fields.js";
export type { AskForm } from "./ask-fields.js";
export { CONSOLE_VOCABS, createCodeHost, provideCodeHost } from "./code-host.js";
export type { CodeHost } from "./code-host.js";
export { provideAskHost } from "./ask-host.js";
export type { AskHost } from "./ask-host.js";
export { createVariableSession } from "./variable-session.js";
export type { VariableSession } from "./variable-session.js";
export { asVariable, nameProblem } from "./variables.js";
export type { Variable, VariableChanges, VariableData } from "./variables.js";
export { loadSaved, loadValue, saveValue } from "./value-text.js";
