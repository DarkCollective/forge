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
 * Shape validation of every message that crosses the worker boundary (RECIPES.md section 8.4). The
 * guards check the envelope and the option objects strictly. The recipe is untrusted JSON that the
 * validator checks later, and the bake results are checked one level deep (their contents come from
 * our own code).
 */
import { DEFAULT_LIMITS, EFFECT_LABELS } from "@forge/lang";
import { asVariable, nameProblem } from "@forge/ops";
import { MAX_PACKS, MAX_PACK_ID_CHARS } from "./types.js";
import type { ClientMessage, WorkerMessage } from "./types.js";

/** Largest source text of one user unit, and the most units and vocabulary names in an `init`. */
const MAX_UNIT_CHARS = 1_048_576;
const MAX_UNITS = 64;
const MAX_VOCABS = 256;
const MAX_NAME_CHARS = 256;
/**
 * Entries of `inputs` that the shape guard lets through. Anything above `BAKE_INPUT_LIMITS.maxInputs` is a bad
 * request answered with a result (`input-count`), not a malformed message, so the guard only stops the absurd.
 */
const MAX_WIRE_INPUTS = 4096;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True when the object has no own key outside `allowed` (accessors count as keys, they are not read). */
function onlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Reflect.ownKeys(value).every((k) => typeof k === "string" && allowed.includes(k));
}

function ownData(value: Record<string, unknown>, key: string): unknown {
  const d = Object.getOwnPropertyDescriptor(value, key);
  return d !== undefined && "value" in d ? d.value : undefined;
}

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function tagOf(value: unknown): string {
  return Object.prototype.toString.call(value);
}

function isArrayBuffer(value: unknown): value is ArrayBuffer {
  return tagOf(value) === "[object ArrayBuffer]";
}

function isSharedArrayBuffer(value: unknown): boolean {
  return (
    tagOf(value) === "[object SharedArrayBuffer]" &&
    (value as { byteLength: number }).byteLength >= 4
  );
}

function isString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max;
}

/** `inputs` of a `bake` message: the shape only. The names and counts are rules for the core (inputs.ts). */
function isWireInputs(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > MAX_WIRE_INPUTS) return false;
  return value.every(
    (v: unknown) =>
      isObject(v) &&
      onlyKeys(v, ["name", "data"]) &&
      typeof ownData(v, "name") === "string" &&
      isArrayBuffer(ownData(v, "data")),
  );
}

/** More variables than a page keeps, and a longer value than it keeps: the guard only stops the absurd. */
const MAX_WIRE_VARIABLES = 4096;
const MAX_VARIABLE_UNITS = 16 * 1024 * 1024;

const isVariableName = (v: unknown): boolean => typeof v === "string" && nameProblem(v) === null;

/** `variables` of the options of a `bake`: names and texts. A text that is no value is a variable that cannot be read. */
function isVariableList(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > MAX_WIRE_VARIABLES) return false;
  return value.every(
    (v: unknown) =>
      isObject(v) &&
      onlyKeys(v, ["name", "data"]) &&
      isVariableName(ownData(v, "name")) &&
      isString(ownData(v, "data"), MAX_VARIABLE_UNITS),
  );
}

/** `variables` of a result. */
function isVariableChanges(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isObject(value) || !onlyKeys(value, ["set", "removed"])) return false;
  const set = ownData(value, "set");
  const removed = ownData(value, "removed");
  return (
    Array.isArray(set) &&
    set.every((v) => asVariable(v) !== null) &&
    Array.isArray(removed) &&
    removed.every(isVariableName)
  );
}

/** Bounds of an `ext.check` request: the text of an `ext` parameter is at most 4,096 code points (`maxExtChars`). */
const MAX_EXT_TEXT_UNITS = 16_384;
const MAX_EXT_INPUTS = 32;
const MAX_EXT_COLUMNS = 256;

function isExtInput(value: unknown): boolean {
  if (!isObject(value) || !onlyKeys(value, ["name", "schema"])) return false;
  if (!isString(ownData(value, "name"), MAX_NAME_CHARS)) return false;
  const schema = ownData(value, "schema");
  if (schema === undefined) return true;
  return (
    Array.isArray(schema) &&
    schema.length <= MAX_EXT_COLUMNS &&
    schema.every(
      (c: unknown) =>
        isObject(c) &&
        onlyKeys(c, ["name", "type"]) &&
        isString(ownData(c, "name"), MAX_NAME_CHARS * 4) &&
        isString(ownData(c, "type"), MAX_NAME_CHARS),
    )
  );
}

/** `request` of an `ext.check`: the shape only; which kind has a checker is the worker's answer. */
function isExtCheckRequest(value: unknown): boolean {
  if (!isObject(value) || !onlyKeys(value, ["kind", "text", "op", "param", "inputs"])) return false;
  if (!isString(ownData(value, "kind"), MAX_NAME_CHARS)) return false;
  if (!isString(ownData(value, "text"), MAX_EXT_TEXT_UNITS)) return false;
  if (!isString(ownData(value, "op"), MAX_NAME_CHARS)) return false;
  if (!isString(ownData(value, "param"), MAX_NAME_CHARS)) return false;
  const inputs = ownData(value, "inputs");
  return (
    inputs === undefined ||
    (Array.isArray(inputs) && inputs.length <= MAX_EXT_INPUTS && inputs.every(isExtInput))
  );
}

function isExtCheckAnswer(value: unknown): boolean {
  if (!isObject(value)) return false;
  switch (ownData(value, "status")) {
    case "ok":
      return onlyKeys(value, ["status"]);
    case "invalid": {
      const line = ownData(value, "line");
      const column = ownData(value, "column");
      return (
        onlyKeys(value, ["status", "message", "line", "column"]) &&
        typeof ownData(value, "message") === "string" &&
        (line === undefined || isId(line)) &&
        (column === undefined || isId(column))
      );
    }
    case "unavailable":
      return onlyKeys(value, ["status", "reason"]) && typeof ownData(value, "reason") === "string";
    default:
      return false;
  }
}

/** The longest `payload` of an `ext.view`, in UTF-16 units: a recipe, its options and the text of the tabs it may print. */
export const MAX_EXT_VIEW_UNITS = 4 * 1024 * 1024;
const MAX_VIEW_NOTES = 1000;
const MAX_VIEW_PATHS = 1000;

function isExtViewRequest(value: unknown): boolean {
  return (
    isObject(value) &&
    onlyKeys(value, ["kind", "payload"]) &&
    isString(ownData(value, "kind"), MAX_NAME_CHARS) &&
    isString(ownData(value, "payload"), MAX_EXT_VIEW_UNITS)
  );
}

function isViewNotes(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > MAX_VIEW_NOTES) return false;
  return value.every((n: unknown) => {
    if (!isObject(n) || !onlyKeys(n, ["message", "paths"])) return false;
    const paths = ownData(n, "paths");
    return (
      typeof ownData(n, "message") === "string" &&
      Array.isArray(paths) &&
      paths.length <= MAX_VIEW_PATHS &&
      paths.every((p: unknown) => typeof p === "string")
    );
  });
}

function isExtViewAnswer(value: unknown): boolean {
  if (!isObject(value)) return false;
  switch (ownData(value, "status")) {
    case "ok":
      return (
        onlyKeys(value, ["status", "text", "notes"]) &&
        typeof ownData(value, "text") === "string" &&
        isViewNotes(ownData(value, "notes"))
      );
    case "failed":
      return (
        onlyKeys(value, ["status", "message", "notes"]) &&
        typeof ownData(value, "message") === "string" &&
        isViewNotes(ownData(value, "notes"))
      );
    case "unavailable":
      return onlyKeys(value, ["status", "reason"]) && typeof ownData(value, "reason") === "string";
    default:
      return false;
  }
}

/** `request` of an `ext.count`: the kind and the JSON pointer of the step. Which kind has a counter is the worker's answer. */
function isExtCountRequest(value: unknown): boolean {
  return (
    isObject(value) &&
    onlyKeys(value, ["kind", "path"]) &&
    isString(ownData(value, "kind"), MAX_NAME_CHARS) &&
    isString(ownData(value, "path"), MAX_EXT_TEXT_UNITS)
  );
}

function isExtCountAnswer(value: unknown): boolean {
  if (!isObject(value)) return false;
  switch (ownData(value, "status")) {
    case "ok":
      return onlyKeys(value, ["status", "rows"]) && isId(ownData(value, "rows"));
    case "failed":
      return (
        onlyKeys(value, ["status", "code", "message"]) &&
        typeof ownData(value, "code") === "string" &&
        typeof ownData(value, "message") === "string"
      );
    case "unavailable":
      return onlyKeys(value, ["status", "reason"]) && typeof ownData(value, "reason") === "string";
    default:
      return false;
  }
}

const PACK_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** `packs` of an `init`: at most `MAX_PACKS` ids of the pack id pattern, no duplicates. Which ids exist is the worker's check. */
function isPackList(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > MAX_PACKS) return false;
  const seen = new Set<string>();
  for (const id of value as unknown[]) {
    if (!isString(id, MAX_PACK_ID_CHARS) || !PACK_ID.test(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

function isInit(value: unknown): boolean {
  if (!isObject(value) || !onlyKeys(value, ["vocabs", "units", "packs"])) return false;
  if (!isPackList(ownData(value, "packs"))) return false;
  const vocabs = ownData(value, "vocabs");
  if (vocabs !== undefined && vocabs !== "all") {
    if (!Array.isArray(vocabs) || vocabs.length > MAX_VOCABS) return false;
    if (!vocabs.every((v) => isString(v, MAX_NAME_CHARS))) return false;
  }
  const units = ownData(value, "units");
  if (units === undefined) return true;
  if (!Array.isArray(units) || units.length > MAX_UNITS) return false;
  return units.every(
    (u) =>
      isObject(u) &&
      onlyKeys(u, ["name", "source"]) &&
      isString(ownData(u, "name"), MAX_NAME_CHARS) &&
      isString(ownData(u, "source"), MAX_UNIT_CHARS),
  );
}

function isLimits(value: unknown): boolean {
  if (!isObject(value)) return false;
  return Reflect.ownKeys(value).every((k) => {
    const v = typeof k === "string" ? ownData(value, k) : undefined;
    return (
      typeof k === "string" &&
      Object.hasOwn(DEFAULT_LIMITS, k) &&
      typeof v === "number" &&
      !Number.isNaN(v) &&
      v >= 0
    );
  });
}

const OPTION_KEY = /^[a-z][a-z0-9]*(-[a-z0-9]+)*\.[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** `BakeOptions.options`: at most 32 entries, keys `<pack-id>.<name>`, scalar values. Absent is fine. */
function isRunOptions(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isObject(value)) return false;
  const keys = Reflect.ownKeys(value);
  return (
    keys.length <= 32 &&
    keys.every((k) => {
      if (typeof k !== "string" || k.length > 64 || !OPTION_KEY.test(k)) return false;
      const v = ownData(value, k);
      return (
        (typeof v === "string" && v.length <= 256) ||
        typeof v === "boolean" ||
        (typeof v === "number" && Number.isFinite(v))
      );
    })
  );
}

function isOptions(value: unknown): boolean {
  if (
    !isObject(value) ||
    !onlyKeys(value, ["trust", "limits", "pins", "debug", "deny", "options", "variables"])
  )
    return false;
  if (!isVariableList(ownData(value, "variables"))) return false;
  if (!isRunOptions(ownData(value, "options"))) return false;
  const trust = ownData(value, "trust");
  if (trust !== undefined && trust !== "trusted" && trust !== "untrusted") return false;
  const pins = ownData(value, "pins");
  if (pins !== undefined && pins !== "ignore" && pins !== "warn" && pins !== "strict") return false;
  const limits = ownData(value, "limits");
  if (limits !== undefined && !isLimits(limits)) return false;
  const deny = ownData(value, "deny");
  if (
    deny !== undefined &&
    !(
      Array.isArray(deny) &&
      deny.every((l) => typeof l === "string" && (EFFECT_LABELS as readonly string[]).includes(l))
    )
  ) {
    return false;
  }
  const debug = ownData(value, "debug");
  if (debug === undefined) return true;
  if (!isObject(debug) || !onlyKeys(debug, ["startPaused"])) return false;
  const sp = ownData(debug, "startPaused");
  return sp === undefined || typeof sp === "boolean";
}

/**
 * Accepts any integer `protocol`: a mismatch is answered with `init-error` (`E_PROTOCOL`) by the
 * worker side, not with `fatal`.
 */
export function isClientMessage(value: unknown): value is ClientMessage {
  if (!isObject(value)) return false;
  switch (ownData(value, "type")) {
    case "init":
      return (
        onlyKeys(value, ["type", "reqId", "protocol", "init"]) &&
        isId(ownData(value, "reqId")) &&
        Number.isSafeInteger(ownData(value, "protocol")) &&
        isInit(ownData(value, "init"))
      );
    case "bake": {
      if (!onlyKeys(value, ["type", "id", "recipe", "input", "inputs", "options", "abort"])) {
        return false;
      }
      const abort = ownData(value, "abort");
      return (
        isId(ownData(value, "id")) &&
        isArrayBuffer(ownData(value, "input")) &&
        isWireInputs(ownData(value, "inputs")) &&
        isOptions(ownData(value, "options")) &&
        (abort === undefined || isSharedArrayBuffer(abort))
      );
    }
    case "step":
    case "continue":
    case "cancel":
      return onlyKeys(value, ["type", "id"]) && isId(ownData(value, "id"));
    case "dispose":
      return onlyKeys(value, ["type"]);
    case "ext.check":
      return (
        onlyKeys(value, ["type", "reqId", "request"]) &&
        isId(ownData(value, "reqId")) &&
        isExtCheckRequest(ownData(value, "request"))
      );
    case "ext.count": {
      const abort = ownData(value, "abort");
      return (
        onlyKeys(value, ["type", "reqId", "request", "abort"]) &&
        isId(ownData(value, "reqId")) &&
        isExtCountRequest(ownData(value, "request")) &&
        (abort === undefined || isSharedArrayBuffer(abort))
      );
    }
    case "ext.view":
      return (
        onlyKeys(value, ["type", "reqId", "request"]) &&
        isId(ownData(value, "reqId")) &&
        isExtViewRequest(ownData(value, "request"))
      );
    default:
      return false;
  }
}

function isBakeError(value: unknown): boolean {
  return (
    isObject(value) &&
    typeof ownData(value, "code") === "string" &&
    typeof ownData(value, "message") === "string" &&
    isObject(ownData(value, "detail"))
  );
}

function isRegisterView(value: unknown): boolean {
  return (
    isObject(value) &&
    onlyKeys(value, ["name", "path", "value"]) &&
    typeof ownData(value, "name") === "string" &&
    typeof ownData(value, "path") === "string" &&
    isObject(ownData(value, "value"))
  );
}

function isEvent(value: unknown): boolean {
  if (!isObject(value) || !isId(ownData(value, "id"))) return false;
  switch (ownData(value, "type")) {
    case "progress":
      return ["done", "total", "vmSteps", "elapsedMs"].every(
        (k) => typeof ownData(value, k) === "number",
      );
    case "paused": {
      // `registers` is optional: a `paused` message of the v1 shape stays valid (RECIPES-1.1.md section 4.10).
      const registers = ownData(value, "registers");
      // `dataInfo` is optional too (RECIPES-1.2.md section 7.5): a client may ignore it.
      const dataInfo = ownData(value, "dataInfo");
      return (
        typeof ownData(value, "path") === "string" &&
        isObject(ownData(value, "data")) &&
        (dataInfo === undefined ||
          (isObject(dataInfo) && typeof ownData(dataInfo, "tag") === "string")) &&
        (registers === undefined ||
          (Array.isArray(registers) && registers.every((r: unknown) => isRegisterView(r))))
      );
    }
    case "resumed":
      return true;
    default:
      return false;
  }
}

function isResult(value: unknown): boolean {
  if (!isObject(value) || !isId(ownData(value, "id"))) return false;
  if (!Array.isArray(ownData(value, "steps")) || !Array.isArray(ownData(value, "coercions"))) {
    return false;
  }
  if (!Array.isArray(ownData(value, "warnings")) || !isObject(ownData(value, "stats"))) {
    return false;
  }
  return ownData(value, "ok") === true
    ? isObject(ownData(value, "output")) && isVariableChanges(ownData(value, "variables"))
    : ownData(value, "ok") === false && isBakeError(ownData(value, "error"));
}

export function isWorkerMessage(value: unknown): value is WorkerMessage {
  if (!isObject(value)) return false;
  switch (ownData(value, "type")) {
    case "ready": {
      const info = ownData(value, "info");
      return (
        isId(ownData(value, "reqId")) &&
        isObject(info) &&
        typeof ownData(info, "catalogueVersion") === "string" &&
        Array.isArray(ownData(info, "vocabs")) &&
        Array.isArray(ownData(info, "packs"))
      );
    }
    case "init-error":
      return isId(ownData(value, "reqId")) && isBakeError(ownData(value, "error"));
    case "event":
      return isId(ownData(value, "id")) && isEvent(ownData(value, "event"));
    case "result":
      return isId(ownData(value, "id")) && isResult(ownData(value, "result"));
    case "fatal":
      return typeof ownData(value, "message") === "string";
    case "ext.checked":
      return isId(ownData(value, "reqId")) && isExtCheckAnswer(ownData(value, "answer"));
    case "ext.counted":
      return isId(ownData(value, "reqId")) && isExtCountAnswer(ownData(value, "answer"));
    case "ext.viewed":
      return isId(ownData(value, "reqId")) && isExtViewAnswer(ownData(value, "answer"));
    default:
      return false;
  }
}
