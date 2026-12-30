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
/**
 * The share URL codec (RECIPES.md section 7): `#v=1&r=<m><payload>&i=<m><payload>&ie=<enc>&k=<m><payload>`.
 *
 * The fragment is untrusted. Checks run cheapest first, the first failure wins, inflation has an output budget,
 * and a decoded recipe is validated and rebuilt from a whitelist of keys. Nothing here throws.
 */
import type { EncodingName } from "@forge/lang";
import { deflateRaw, inflateRaw } from "./deflate.js";
import { base64UrlDecode, base64UrlEncode, utf8DecodeStrict, utf8Encode } from "./encoding.js";
import { dropDefaultOptions, isEncodedShape, normaliseRecipe, pinOps } from "./normalise.js";
import { opIndex } from "./opindex.js";
import { REGISTER_NAME_RE, RESERVED_VARIABLE_NAMES, isReference } from "./registers.js";
import { inputNames, packsUsed } from "./uses.js";
import { validateRecipe } from "./validate.js";
import { SHARE_FORMAT_VERSION, SHARE_LIMITS } from "./types.js";
import type {
  CatalogueView,
  DecodeShareOptions,
  DecodeShareResult,
  EncodeShareOptions,
  EncodeShareResult,
  OpStep,
  OpTest,
  Recipe,
  RecipeIssue,
  ShareError,
  ShareErrorCode,
  ShareState,
  ShareTab,
  ShareVariable,
  Step,
} from "./types.js";

const ENCODINGS: readonly string[] = ["utf8", "hex", "latin1", "base64"];
const VALUE_RE = /^[A-Za-z0-9_-]*$/;
const OTHER_KEY_RE = /^[a-z][a-z0-9]{0,7}$/;
const KNOWN_KEYS: ReadonlySet<string> = new Set(["v", "r", "i", "ie", "n", "t", "k"]);

function fail(
  code: ShareErrorCode,
  message: string,
  issues?: readonly RecipeIssue[],
): { ok: false; error: ShareError } {
  return { ok: false, error: issues === undefined ? { code, message } : { code, message, issues } };
}

// ---------------------------------------------------------------------------------------------
// Encoding
// ---------------------------------------------------------------------------------------------

/** `<m><base64url>`: deflate-raw (method 1) only when strictly shorter than stored (method 0). */
async function payload(bytes: Uint8Array): Promise<string> {
  const stored = `0${base64UrlEncode(bytes)}`;
  try {
    const deflated = `1${base64UrlEncode(await deflateRaw(bytes))}`;
    return deflated.length < stored.length ? deflated : stored;
  } catch {
    return stored;
  }
}

// ---------------------------------------------------------------------------------------------
// Tab names and the tab bundle (RECIPES-1.2.md section 11)
// ---------------------------------------------------------------------------------------------

/** A legal tab name: 1 to `maxTabNameChars` code points, well-formed, no C0 or C1 control character. */
function validTabName(name: string): boolean {
  if (name.length === 0 || name.length > SHARE_LIMITS.maxTabNameChars * 2) return false;
  let count = 0;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (c <= 0x1f || (c >= 0x80 && c <= 0x9f)) return false;
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = name.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i++;
    } else if (c >= 0xdc00 && c <= 0xdfff) return false;
    count++;
  }
  return count <= SHARE_LIMITS.maxTabNameChars;
}

/** The tab bundle bytes of RECIPES-1.2.md section 11.2. The names must already be valid. */
function encodeBundle(tabs: readonly ShareTab[]): Uint8Array {
  const names = tabs.map((t) => utf8Encode(t.name));
  let size = 0;
  tabs.forEach((t, k) => {
    size += 2 + (names[k] as Uint8Array).length + 4 + t.bytes.length;
  });
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let at = 0;
  tabs.forEach((t, k) => {
    const name = names[k] as Uint8Array;
    view.setUint16(at, name.length);
    out.set(name, at + 2);
    at += 2 + name.length;
    view.setUint32(at, t.bytes.length);
    out.set(t.bytes, at + 4);
    at += 4 + t.bytes.length;
  });
  return out;
}

/** Parses a tab bundle; `mainName` is the `n` of the link, which no entry may repeat. */
function decodeBundle(bytes: Uint8Array, mainName: string | undefined): ShareTab[] | ShareError {
  const malformed = (message: string): ShareError => ({ code: "malformed", message });
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const seen = new Set<string>();
  const tabs: ShareTab[] = [];
  let at = 0;
  while (at < bytes.length) {
    if (tabs.length >= SHARE_LIMITS.maxTabs) return malformed("too many tabs");
    if (at + 2 > bytes.length) return malformed("the tab bundle ends inside a name length");
    const nameLength = view.getUint16(at);
    at += 2;
    if (nameLength < 1 || nameLength > SHARE_LIMITS.maxTabNameChars * 4) {
      return malformed("a tab name length is out of range");
    }
    if (at + nameLength + 4 > bytes.length) return malformed("the tab bundle is truncated");
    const name = utf8DecodeStrict(bytes.subarray(at, at + nameLength));
    at += nameLength;
    if (name === null) return malformed("a tab name is not well-formed UTF-8");
    if (!validTabName(name)) return malformed("a tab name is not valid");
    if (seen.has(name) || name === mainName) return malformed("a tab name is repeated");
    seen.add(name);
    const dataLength = view.getUint32(at);
    at += 4;
    if (dataLength > bytes.length - at) return malformed("the tab bundle is truncated");
    tabs.push({ name, bytes: bytes.slice(at, at + dataLength) });
    at += dataLength;
  }
  if (tabs.length === 0) return malformed("the tab bundle has no entries");
  return tabs;
}

// ---------------------------------------------------------------------------------------------
// Variables (Appendix F.7)
// ---------------------------------------------------------------------------------------------

/** The variables as JSON, `[[name, value], …]`, each value being the tagged JSON of its `data`. */
function encodeVariables(variables: readonly ShareVariable[]): Uint8Array {
  return utf8Encode(JSON.stringify(variables.map((v) => [v.name, JSON.parse(v.data) as unknown])));
}

function decodeVariables(bytes: Uint8Array): ShareVariable[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(utf8DecodeStrict(bytes) ?? "");
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > SHARE_LIMITS.maxVariables)
    return null;
  const out = new Map<string, string>();
  for (const entry of parsed as unknown[]) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [name, value] = entry as unknown[];
    if (typeof name !== "string" || !REGISTER_NAME_RE.test(name)) return null;
    if (RESERVED_VARIABLE_NAMES.includes(name) || out.has(name) || !Array.isArray(value))
      return null;
    out.set(name, JSON.stringify(value));
  }
  return [...out].map(([name, data]) => ({ name, data }));
}

type OpLike = OpStep | OpTest;

/** Calls `visit` for every op step and op test, with its JSON pointer. Iterative. */
function forEachOp(steps: readonly Step[], visit: (op: OpLike, path: string) => void): void {
  const stack: { step: Step; path: string }[] = [];
  for (let i = steps.length - 1; i >= 0; i--)
    stack.push({ step: steps[i] as Step, path: `/steps/${i}` });
  while (stack.length > 0) {
    const { step, path } = stack.pop() as { step: Step; path: string };
    const push = (list: readonly Step[], key: string): void => {
      for (let i = list.length - 1; i >= 0; i--) {
        stack.push({ step: list[i] as Step, path: `${path}/${key}/${i}` });
      }
    };
    switch (step.kind) {
      case "op":
        visit(step, path);
        break;
      case "if":
        if (step.test.kind === "op") visit(step.test, `${path}/test`);
        push(step.then, "then");
        push(step.else ?? [], "else");
        break;
      case "fork":
      case "subsection":
      case "repeat":
      case "register":
        push(step.steps, "steps");
        break;
      case "comment":
      case "return":
        break;
    }
  }
}

/** A `secret-in-url` warning for every `key` parameter that is present and differs from its default. */
function secretWarnings(recipe: Recipe, catalogue: CatalogueView): RecipeIssue[] {
  const index = opIndex(catalogue);
  const out: RecipeIssue[] = [];
  forEachOp(recipe.steps, (op, path) => {
    const entry = index.find(op.op);
    if (entry === undefined || op.params === undefined) return;
    for (const spec of entry.op.params) {
      if (spec.type !== "key" || !Object.hasOwn(op.params, spec.name)) continue;
      const given = (op.params as Record<string, unknown>)[spec.name];
      // A reference carries no literal: the key comes from the data, not from the link (section 4.9).
      if (isReference(given)) continue;
      const def = spec.default;
      const same =
        isEncodedShape(given) &&
        isEncodedShape(def) &&
        given.value === def.value &&
        given.enc === def.enc;
      if (!same) {
        out.push({
          code: "secret-in-url",
          severity: "warning",
          path: `${path}/params/${spec.name}`,
          message: `the key parameter '${spec.name}' would be written into the link`,
          detail: { param: spec.name },
        });
      }
    }
  });
  return out;
}

async function encodeInner(
  state: ShareState,
  options?: EncodeShareOptions,
): Promise<EncodeShareResult> {
  const catalogue = options?.catalogue;
  const checked = validateRecipe(state.recipe, catalogue, { pins: "ignore" });
  if (!checked.ok) return fail("invalid-recipe", "the pipeline is not valid", checked.issues);
  const warnings: RecipeIssue[] = [...checked.issues];
  let recipe = checked.recipe;
  if (catalogue !== undefined) {
    recipe = dropDefaultOptions(pinOps(recipe, catalogue, true), catalogue);
    warnings.push(...secretWarnings(recipe, catalogue));
  }
  const recipeBytes = utf8Encode(JSON.stringify(normaliseRecipe(recipe)));
  if (recipeBytes.length > SHARE_LIMITS.maxRecipeBytes) {
    return fail("too-large", `the pipeline is larger than ${SHARE_LIMITS.maxRecipeBytes} bytes`);
  }
  let fragment = `v=${SHARE_FORMAT_VERSION}&r=${await payload(recipeBytes)}`;
  const names = [...new Set(inputNames(recipe).map((n) => n.name))];
  if (state.input !== undefined) {
    if (state.input.length > SHARE_LIMITS.maxInputBytes) {
      return fail(
        "input-too-large",
        `the input is larger than ${SHARE_LIMITS.maxInputBytes} bytes`,
      );
    }
    const ie = state.inputEncoding ?? "utf8";
    if (!ENCODINGS.includes(ie)) return fail("malformed", "inputEncoding is not a known encoding");
    fragment += `&i=${await payload(state.input)}&ie=${ie}`;
    // Only a tab that a step reads by name is carried, and the main tab's name only when one does (11.3).
    if (state.inputName !== undefined && names.includes(state.inputName)) {
      if (!validTabName(state.inputName)) return fail("malformed", "inputName is not a valid name");
      fragment += `&n=${await payload(utf8Encode(state.inputName))}`;
    }
  }
  const carried: ShareTab[] = [];
  for (const name of names) {
    if (name === state.inputName) continue;
    const tab = state.tabs?.find((t) => t.name === name);
    if (tab === undefined) continue;
    if (!validTabName(name)) return fail("malformed", "a tab name is not valid");
    carried.push(tab);
  }
  if (carried.length > 0) {
    if (carried.length > SHARE_LIMITS.maxTabs) {
      return fail("too-large", `the link carries more than ${SHARE_LIMITS.maxTabs} tabs`);
    }
    const bundle = encodeBundle(carried);
    if (bundle.length > SHARE_LIMITS.maxTabsBytes) {
      return fail("input-too-large", `the tabs are larger than ${SHARE_LIMITS.maxTabsBytes} bytes`);
    }
    fragment += `&t=${await payload(bundle)}`;
  }
  if (state.variables !== undefined && state.variables.length > 0) {
    const bytes = encodeVariables(state.variables);
    if (bytes.length > SHARE_LIMITS.maxVariablesBytes) {
      return fail(
        "too-large",
        `the variables are larger than ${SHARE_LIMITS.maxVariablesBytes} bytes`,
      );
    }
    if (decodeVariables(bytes) === null) return fail("malformed", "a variable cannot be written");
    fragment += `&k=${await payload(bytes)}`;
  }
  if (fragment.length > SHARE_LIMITS.maxFragmentChars) {
    return fail(
      "fragment-too-long",
      `the link is longer than ${SHARE_LIMITS.maxFragmentChars} characters`,
    );
  }
  return { ok: true, fragment, warnings };
}

/** The fragment (without `#`) for a recipe and optionally its input. Validates, pins and normalises first. Never throws. */
export async function encodeShare(
  state: ShareState,
  options?: EncodeShareOptions,
): Promise<EncodeShareResult> {
  try {
    return await encodeInner(state, options);
  } catch {
    return fail("invalid-recipe", "the state could not be encoded");
  }
}

// ---------------------------------------------------------------------------------------------
// Decoding
// ---------------------------------------------------------------------------------------------

/** The `key=value` pairs of a fragment, or the error. */
function splitPairs(body: string): Map<string, string> | ShareError {
  const malformed = (message: string): ShareError => ({ code: "malformed", message });
  const parts = body.split("&");
  if (parts.length > SHARE_LIMITS.maxPairs) return malformed("too many pairs");
  const pairs = new Map<string, string>();
  for (const part of parts) {
    const pieces = part.split("=");
    if (pieces.length !== 2) return malformed("each pair is key=value");
    const [key, value] = pieces as [string, string];
    if (!KNOWN_KEYS.has(key) && !OTHER_KEY_RE.test(key)) return malformed("bad key");
    if (value === "" || !VALUE_RE.test(value)) return malformed("bad value");
    if (KNOWN_KEYS.has(key) && pairs.has(key)) return malformed("repeated key");
    if (pairs.size === 0 && key !== "v") return malformed("v must come first");
    pairs.set(key, value);
  }
  return pairs;
}

/** Splits `<m><base64url>` into the method and the bytes. */
function unpack(value: string): { method: "0" | "1"; bytes: Uint8Array } | ShareError {
  const method = value.charAt(0);
  if (method !== "0" && method !== "1")
    return { code: "malformed", message: "unknown payload method" };
  const bytes = base64UrlDecode(value.slice(1));
  if (bytes === null)
    return { code: "bad-base64", message: "the payload is not canonical base64url" };
  return { method, bytes };
}

function isShareError(x: object): x is ShareError {
  return "code" in x;
}

async function expand(
  packed: { method: "0" | "1"; bytes: Uint8Array },
  budget: number,
): Promise<Uint8Array | ShareError> {
  if (packed.method === "0") {
    return packed.bytes.length > budget
      ? { code: "too-large", message: `the payload is larger than ${budget} bytes` }
      : packed.bytes;
  }
  const inflated = await inflateRaw(packed.bytes, budget);
  if (inflated.ok) return inflated.bytes;
  return inflated.reason === "too-large"
    ? { code: "too-large", message: `the payload inflates to more than ${budget} bytes` }
    : { code: "bad-compression", message: "the payload is not a valid deflate stream" };
}

async function decodeInner(
  fragment: string,
  options?: DecodeShareOptions,
): Promise<DecodeShareResult> {
  const body = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  if (body.length > SHARE_LIMITS.maxFragmentChars) {
    return fail(
      "fragment-too-long",
      `the link is longer than ${SHARE_LIMITS.maxFragmentChars} characters`,
    );
  }
  const pairs = splitPairs(body);
  if (!(pairs instanceof Map)) return { ok: false, error: pairs };
  if (pairs.get("v") !== String(SHARE_FORMAT_VERSION)) {
    return fail("unsupported-version", "this link has an unsupported format version");
  }
  const r = pairs.get("r");
  if (r === undefined) return fail("malformed", "r is missing");
  const i = pairs.get("i");
  const ie = pairs.get("ie");
  if (ie !== undefined && (i === undefined || !ENCODINGS.includes(ie))) {
    return fail("malformed", "ie is unknown or has no i");
  }

  const n = pairs.get("n");
  const t = pairs.get("t");
  if (n !== undefined && i === undefined) return fail("malformed", "n has no i");

  const packedRecipe = unpack(r);
  if (isShareError(packedRecipe)) return { ok: false, error: packedRecipe };
  const packedInput = i === undefined ? undefined : unpack(i);
  if (packedInput !== undefined && isShareError(packedInput))
    return { ok: false, error: packedInput };

  const packedName = n === undefined ? undefined : unpack(n);
  if (packedName !== undefined && isShareError(packedName)) return { ok: false, error: packedName };
  const packedTabs = t === undefined ? undefined : unpack(t);
  if (packedTabs !== undefined && isShareError(packedTabs)) return { ok: false, error: packedTabs };

  const k = pairs.get("k");
  const packedVariables = k === undefined ? undefined : unpack(k);
  if (packedVariables !== undefined && isShareError(packedVariables))
    return { ok: false, error: packedVariables };

  const recipeBytes = await expand(packedRecipe, SHARE_LIMITS.maxRecipeBytes);
  if (!(recipeBytes instanceof Uint8Array)) return { ok: false, error: recipeBytes };
  let input: Uint8Array | undefined;
  if (packedInput !== undefined) {
    const expanded = await expand(packedInput, SHARE_LIMITS.maxInputBytes);
    if (!(expanded instanceof Uint8Array)) return { ok: false, error: expanded };
    input = expanded;
  }
  let nameBytes: Uint8Array | undefined;
  if (packedName !== undefined) {
    const expanded = await expand(packedName, SHARE_LIMITS.maxTabNameChars * 4);
    if (!(expanded instanceof Uint8Array)) return { ok: false, error: expanded };
    nameBytes = expanded;
  }
  let tabBytes: Uint8Array | undefined;
  if (packedTabs !== undefined) {
    const expanded = await expand(packedTabs, SHARE_LIMITS.maxTabsBytes);
    if (!(expanded instanceof Uint8Array)) return { ok: false, error: expanded };
    tabBytes = expanded;
  }
  let variableBytes: Uint8Array | undefined;
  if (packedVariables !== undefined) {
    const expanded = await expand(packedVariables, SHARE_LIMITS.maxVariablesBytes);
    if (!(expanded instanceof Uint8Array)) return { ok: false, error: expanded };
    variableBytes = expanded;
  }

  const text = utf8DecodeStrict(recipeBytes);
  if (text === null) return fail("bad-json", "the pipeline is not well-formed UTF-8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail("bad-json", "the pipeline is not JSON");
  }
  const packs = options?.packs;
  const checked = validateRecipe(parsed, options?.catalogue, {
    pins: options?.pins ?? "warn",
    ...(packs === undefined ? {} : { packs }),
  });
  const errors = checked.issues.filter((x) => x.severity === "error");
  // Every error is `pack-not-enabled`: the recipe is sound, and the page can offer the packs (section 8.3).
  const needPacks =
    !checked.ok && errors.every((x) => x.code === "pack-not-enabled") && errors.length > 0;
  if (!checked.ok && !needPacks) {
    return fail("invalid-recipe", "the pipeline is not valid", checked.issues);
  }

  // The tabs are read after the recipe has validated, so a bad recipe is reported first (section 11.4).
  let inputName: string | undefined;
  if (nameBytes !== undefined) {
    const decoded = utf8DecodeStrict(nameBytes);
    if (decoded === null || !validTabName(decoded))
      return fail("malformed", "n is not a valid name");
    inputName = decoded;
  }
  let tabs: ShareTab[] | undefined;
  if (tabBytes !== undefined) {
    const bundle = decodeBundle(tabBytes, inputName);
    if (!Array.isArray(bundle)) return { ok: false, error: bundle as ShareError };
    tabs = bundle;
  }
  let variables: ShareVariable[] | undefined;
  if (variableBytes !== undefined) {
    const decoded = decodeVariables(variableBytes);
    if (decoded === null) return fail("malformed", "the variables of the link are not valid");
    variables = decoded;
  }
  const inputEncoding = (ie ?? "utf8") as EncodingName;
  const recipe = normaliseRecipe(
    needPacks ? (parsed as Recipe) : (checked as { recipe: Recipe }).recipe,
  );
  if (needPacks) {
    const used = packs === undefined ? [] : packsUsed(recipe, packs);
    const ids = new Set<string>();
    for (const x of errors) ids.add(String(x.detail?.pack));
    return {
      ok: false,
      error: {
        code: "packs-needed",
        message: "the pipeline uses packs that are not enabled",
        recipe,
        packs: used.filter((u) => ids.has(u.pack)).map((u) => u.pack),
        ...(input === undefined ? {} : { input }),
        inputEncoding,
        ...(inputName === undefined ? {} : { inputName }),
        ...(tabs === undefined ? {} : { tabs }),
        ...(variables === undefined ? {} : { variables }),
      },
    };
  }
  return {
    ok: true,
    recipe,
    ...(input === undefined ? {} : { input }),
    inputEncoding,
    ...(inputName === undefined ? {} : { inputName }),
    ...(tabs === undefined ? {} : { tabs }),
    ...(variables === undefined ? {} : { variables }),
    warnings: checked.issues,
  };
}

/** Decodes a fragment (with or without the leading `#`). Never throws; the result is data and nothing is run. */
export async function decodeShare(
  fragment: string,
  options?: DecodeShareOptions,
): Promise<DecodeShareResult> {
  try {
    return await decodeInner(String(fragment), options);
  } catch {
    return fail("malformed", "the fragment could not be decoded");
  }
}
