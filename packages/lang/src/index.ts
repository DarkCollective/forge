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
export const FORGE_LANG_VERSION = "0.0.0";
export type * from "./types.js";
export { DEFAULT_LIMITS } from "./types.js";
export { CAPABILITY_EFFECTS, EFFECT_LABELS } from "./effects.js";
export {
  ERROR_CODES,
  ForgeError,
  MAX_SNAPSHOT,
  REDACTED,
  formatErrorMessage,
  isCatchable,
  isCatchableError,
  isForgeError,
  redactDetail,
  redactKeySlots,
  redactSnapshot,
  redactValue,
} from "./errors.js";
export {
  bool,
  bytes,
  codePoints,
  coerce,
  coerceTracked,
  constraintText,
  cpAt,
  cpCompare,
  cpLength,
  cpOffset,
  cpSlice,
  display,
  equals,
  hasLoneSurrogate,
  int,
  intBitLength,
  isSecret,
  list,
  markSecret,
  normaliseInt,
  num,
  optionsText,
  quoteString,
  record,
  repr,
  reprShort,
  runtimeTypeOf,
  sizeOf,
  str,
  typeText,
  validate,
  valueHelpers,
} from "./values.js";
export type { CoerceResult } from "./values.js";
export { CORE_VOCAB, createDictionary, isPrivateName, listWords } from "./dictionary.js";
export {
  CORE_EXT_KINDS,
  NULL_PAYLOAD,
  RESERVED_EXT_KINDS,
  ext,
  extRepr,
  extText,
  getExtKind,
  getLiteralTag,
  kindConformance,
  listExtKinds,
  listLiteralTags,
  nullValue,
  registerExtKind,
  registerLiteralTag,
} from "./ext.js";
export type { ExtKind, ExtMethods, ExtVerbs, GenericWord, KindSamples, LiteralTag } from "./ext.js";
export { JSON_MAX_DEPTH, JSON_MAX_INDENT, jsonToValue, valueToJson } from "./vocab/json.js";
export { read } from "./reader.js";
export {
  INTRINSIC_NAMES,
  compile,
  createIntrinsicEntries,
  createIntrinsicEntry,
  createPrimitiveEntry,
} from "./compiler.js";
export type { EntryOptions } from "./compiler.js";
export {
  RESERVED_WORDS,
  WORD_META_SCHEMA,
  WordMetaBuilder,
  computeHash,
  effectText,
  isReservedWord,
  isVocabName,
  isWordName,
  ownText,
  parseHeader,
  renderHelp,
  renderSee,
  slotText,
} from "./meta.js";
export type { ClauseArg, MetaClause, WordMetaInit } from "./meta.js";
export { sha256 } from "./sha256.js";
export {
  callPrimitive,
  createPrimitiveRegistry,
  definePrimitive,
  primitiveEffect,
} from "./primitives.js";
export type { PrimitiveOptions } from "./primitives.js";
export {
  CORE_INTRINSIC_WORDS,
  CORE_PRIMITIVES,
  CORE_RUNTIME_WORDS,
  registerCorePrimitives,
} from "./vocab/core.js";
export { createRuntime } from "./runtime.js";
export { runVm } from "./vm.js";
