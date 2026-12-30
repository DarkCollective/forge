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
 * The reference validator (RECIPES.md section 3.7). Hand-written: the production CSP forbids `new Function`,
 * so a schema compiler cannot run in the page. `recipe.schema.json` is its executable specification and the
 * tests check that both agree on every structural question.
 *
 * Untrusted input is walked iteratively first (`prewalk`), so the recursion here is bounded by `maxDepth`.
 * Only own data properties are read; accessors are reported, never invoked.
 */
import type { Constraint, ParamSpec } from "@forge/lang";
import { hexDecode, tryDecodeEncoded } from "./encoding.js";
import { checkValuePath, VALUE_PATH_MAX_CHARS } from "./valuepath.js";
import { MAX_ISSUES, clip, codePointLength, echo, hasLoneSurrogate, prewalk } from "./limits.js";
import { opIndex } from "./opindex.js";
import type { OpIndex } from "./opindex.js";
import { childPointer } from "./pointer.js";
import {
  REGISTER_NAME_RE,
  RESERVED_VARIABLE_NAMES,
  findDuplicate,
  lookupRegister,
  scanScopes,
} from "./registers.js";
import { OPTION_KEY_RE, RECIPE_LIMITS, SLOT_FAMILIES, SLOT_NAMES, STEP_KINDS } from "./types.js";
import type {
  CatalogueOpView,
  CatalogueView,
  IssueSeverity,
  PackIndex,
  PinPolicy,
  Recipe,
  RecipeIssue,
  RecipeIssueCode,
  SlotName,
  ValidateOptions,
  ValidationResult,
} from "./types.js";

const QNAME_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}:[^\s:]{1,128}$/u;
const MAX_QNAME_CHARS = 193;
const PARAM_NAME_RE = /^[a-z][a-z0-9-]{0,63}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const CATALOGUE_ID_RE = /^[0-9a-f]{16}$/;
const FLAGS_RE = /^[ims]*$/;
const CANONICAL_INT_RE = /^-?(0|[1-9][0-9]*)$/;
const ENCODINGS: readonly string[] = ["utf8", "hex", "latin1", "base64"];
const SECTION_ENCODINGS: readonly string[] = ["utf8", "latin1"];

const ROOT_FIELDS = new Set(["forge", "name", "description", "catalogue", "options", "steps"]);
const COMMON = ["disabled", "breakpoint", "note"] as const;
/** The five keys of a slot step, in the order that issues name the first of them (RECIPES-1.2.md section 5.2). */
const SLOT_KEYS = ["pipe", "left", "right", "base", "step"] as const;
const PIPE_VALUES: readonly string[] = ["left", "right", "base"];
const OP_FIELDS = new Set(["kind", "op", "params", "hash", ...SLOT_KEYS, ...COMMON]);
const SLOT_FIELDS = new Set(["steps"]);
const FORK_FIELDS = new Set(["kind", "split", "join", "steps", ...COMMON]);
const SUBSECTION_FIELDS = new Set(["kind", "pattern", "flags", "encoding", "steps", ...COMMON]);
const IF_FIELDS = new Set(["kind", "test", "then", "else", ...COMMON]);
const REPEAT_FIELDS = new Set(["kind", "times", "until", "max", "steps", ...COMMON]);
const COMMENT_FIELDS = new Set(["kind", "text"]);
const REGEX_TEST_FIELDS = new Set(["kind", "pattern", "flags", "encoding"]);
const OP_TEST_FIELDS = new Set(["kind", "op", "params", "hash"]);
const ENCODED_FIELDS = new Set(["value", "enc"]);
const REGISTER_FIELDS = new Set(["kind", "name", "keep", "steps", ...COMMON]);
const RETURN_FIELDS = new Set(["kind", ...COMMON]);
const REF_FIELDS = new Set(["ref", "path"]);
const VAR_FIELDS = new Set(["var", "path"]);
const REGISTER_NAME_CONSTRAINT = `pattern ${REGISTER_NAME_RE.source}`;
const REF_IN_STRUCTURE = "register references go in op parameters";

interface Ctx {
  readonly issues: RecipeIssue[];
  errors: number;
  /** Set when the walk must stop: the issue cap or the step cap was hit. */
  done: boolean;
  steps: number;
  /** `register` steps seen so far. */
  registers: number;
  /** Paths of steps that have an error of their own (not counting their children): the scope pass skips them. */
  readonly errored: Set<string>;
  readonly catalogue: CatalogueView | undefined;
  readonly index: OpIndex | undefined;
  readonly pins: PinPolicy;
  readonly packs: PackIndex | undefined;
  /** An op in a pack vocabulary was seen (enabled or not): `catalogue-mismatch` is then not raised (section 8.5). */
  packOp: boolean;
}

function add(
  ctx: Ctx,
  code: RecipeIssueCode,
  severity: IssueSeverity,
  path: string,
  message: string,
  detail?: Record<string, unknown>,
): void {
  if (ctx.done) return;
  if (ctx.issues.length >= MAX_ISSUES) {
    ctx.issues.push({
      code: "limit",
      severity: "error",
      path,
      message: `more than ${MAX_ISSUES} issues; the rest are not reported`,
      detail: { limit: "maxIssues", max: MAX_ISSUES },
    });
    ctx.errors++;
    ctx.done = true;
    return;
  }
  ctx.issues.push(
    detail === undefined
      ? { code, severity, path, message }
      : { code, severity, path, message, detail },
  );
  if (severity === "error") ctx.errors++;
}

function err(
  ctx: Ctx,
  code: RecipeIssueCode,
  path: string,
  message: string,
  detail?: Record<string, unknown>,
): void {
  add(ctx, code, "error", path, message, detail);
}

function typeIssue(ctx: Ctx, path: string, expected: string): void {
  err(ctx, "type", path, `expected ${expected}`, { expected });
}

function badValue(ctx: Ctx, path: string, constraint: string, message: string): void {
  err(ctx, "bad-value", path, message, { constraint });
}

// ---------------------------------------------------------------------------------------------
// Reading values without running user code
// ---------------------------------------------------------------------------------------------

function isPlainObject(v: unknown): v is object {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
}

/** The own data properties of an object, as a `Map` (so `__proto__` is just a key). Null, with an issue, if not an object. */
function fieldsOf(ctx: Ctx, value: unknown, path: string): Map<string, unknown> | null {
  if (!isPlainObject(value)) {
    typeIssue(ctx, path, "an object");
    return null;
  }
  const fields = new Map<string, unknown>();
  for (const key of Object.keys(value)) {
    const d = Object.getOwnPropertyDescriptor(value, key);
    if (d === undefined || !("value" in d)) {
      typeIssue(ctx, childPointer(path, key), "a data property");
    } else {
      fields.set(key, d.value);
    }
  }
  return fields;
}

/** Stands for an array element that could not be read (already reported). */
const UNREADABLE: unique symbol = Symbol("unreadable");

/** The elements of an array, read as data properties. Null, with an issue, if not an array. */
function elementsOf(ctx: Ctx, value: unknown, path: string): unknown[] | null {
  if (!Array.isArray(value)) {
    typeIssue(ctx, path, "an array");
    return null;
  }
  const out: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, i);
    if (d === undefined || !("value" in d)) {
      typeIssue(ctx, childPointer(path, i), "a data property");
      out.push(UNREADABLE);
    } else {
      out.push(d.value);
    }
  }
  return out;
}

/** `unknown-field` for every key not in `allowed`, `required` for every missing name in `required`. */
function checkFields(
  ctx: Ctx,
  fields: Map<string, unknown>,
  path: string,
  allowed: ReadonlySet<string>,
  required: readonly string[],
): void {
  for (const key of fields.keys()) {
    if (!allowed.has(key)) {
      err(ctx, "unknown-field", childPointer(path, key), `unknown field '${clip(key, 40)}'`, {
        field: clip(key, 40),
      });
    }
  }
  for (const name of required) {
    if (!fields.has(name)) {
      err(ctx, "required", childPointer(path, name), `missing required field '${name}'`, {
        field: name,
      });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Structural checks of single values
// ---------------------------------------------------------------------------------------------

/** A string of at most `max` code points without lone surrogates. */
function checkString(ctx: Ctx, v: unknown, path: string, max?: number): v is string {
  if (typeof v !== "string") {
    typeIssue(ctx, path, "a string");
    return false;
  }
  if (hasLoneSurrogate(v)) {
    badValue(ctx, path, "well-formed UTF-16", "the string contains a lone surrogate");
    return false;
  }
  if (max !== undefined && codePointLength(v) > max) {
    badValue(ctx, path, `maxLength ${max}`, `the string is longer than ${max} characters`);
    return false;
  }
  return true;
}

function checkBoolean(ctx: Ctx, v: unknown, path: string): void {
  if (typeof v !== "boolean") typeIssue(ctx, path, "a boolean");
}

function checkCommon(ctx: Ctx, fields: Map<string, unknown>, path: string): void {
  if (fields.has("disabled")) checkBoolean(ctx, fields.get("disabled"), `${path}/disabled`);
  if (fields.has("breakpoint")) checkBoolean(ctx, fields.get("breakpoint"), `${path}/breakpoint`);
  if (fields.has("note")) {
    checkString(ctx, fields.get("note"), `${path}/note`, RECIPE_LIMITS.maxNoteChars);
  }
}

function checkMatches(
  ctx: Ctx,
  v: unknown,
  path: string,
  re: RegExp,
  constraint: string,
  max: number,
): void {
  if (!checkString(ctx, v, path)) return;
  if (codePointLength(v) > max || !re.test(v)) {
    badValue(ctx, path, constraint, `the value does not match ${constraint}`);
  }
}

function checkQname(ctx: Ctx, v: unknown, path: string): boolean {
  const before = ctx.errors;
  checkMatches(ctx, v, path, QNAME_RE, "pattern vocab:word", MAX_QNAME_CHARS);
  return ctx.errors === before;
}

function checkEnum(ctx: Ctx, v: unknown, path: string, options: readonly string[]): v is string {
  if (typeof v !== "string") {
    typeIssue(ctx, path, "a string");
    return false;
  }
  if (!options.includes(v)) {
    badValue(ctx, path, `enum ${options.join("|")}`, `not one of ${options.join(", ")}`);
    return false;
  }
  return true;
}

/** A regex source: at most 1024 code points and it must compile (`bad-regex`). */
function checkRegexSource(ctx: Ctx, v: unknown, path: string): boolean {
  if (!checkString(ctx, v, path)) return false;
  if (codePointLength(v) > RECIPE_LIMITS.maxRegexChars) {
    err(
      ctx,
      "bad-regex",
      path,
      `the pattern is longer than ${RECIPE_LIMITS.maxRegexChars} characters`,
      {
        reason: "too long",
      },
    );
    return false;
  }
  try {
    new RegExp(v, "u");
  } catch (e) {
    const reason = clip(e instanceof Error ? e.message : "does not compile");
    err(ctx, "bad-regex", path, "the pattern does not compile", { reason });
    return false;
  }
  return true;
}

function checkFlags(ctx: Ctx, v: unknown, path: string): void {
  if (typeof v !== "string") {
    typeIssue(ctx, path, "a string");
  } else if (v.length > 3) {
    badValue(ctx, path, "maxLength 3", "at most three flags");
  } else if (!FLAGS_RE.test(v)) {
    badValue(ctx, path, "pattern ^[ims]*$", "flags are any of i, m, s");
  }
}

function checkInteger(ctx: Ctx, v: unknown, path: string, min: number, max: number): void {
  if (typeof v !== "number" || !Number.isInteger(v)) {
    typeIssue(ctx, path, "an integer");
  } else if (v < min || v > max) {
    badValue(ctx, path, `[${min}..${max}]`, `must be between ${min} and ${max}`);
  }
}

/** An `{ value, enc }` object: shape, encoding name and the syntax of `value` for `enc`. */
function checkEncoded(ctx: Ctx, v: unknown, path: string, separator: boolean): void {
  const fields = fieldsOf(ctx, v, path);
  if (fields === null) return;
  if (fields.has("ref") || fields.has("var")) {
    badValue(ctx, path, REF_IN_STRUCTURE, "a register reference is not allowed here");
    return;
  }
  checkFields(ctx, fields, path, ENCODED_FIELDS, ["value", "enc"]);
  const value = fields.get("value");
  const enc = fields.get("enc");
  let valueOk = false;
  if (fields.has("value")) {
    if (typeof value !== "string") typeIssue(ctx, `${path}/value`, "a string");
    else if (separator && value === "") {
      badValue(ctx, `${path}/value`, "minLength 1", "a separator must not be empty");
    } else valueOk = true;
  }
  const encOk = fields.has("enc") && checkEnum(ctx, enc, `${path}/enc`, ENCODINGS);
  if (valueOk && encOk) {
    const bytes = tryDecodeEncoded(value as string, enc as "utf8");
    if (bytes === null) {
      err(ctx, "bad-encoding", `${path}/value`, `the value is not valid ${String(enc)}`, {
        enc,
      });
    } else if (separator && bytes.length === 0) {
      badValue(ctx, `${path}/value`, "non-empty separator", "the separator decodes to no bytes");
    }
  }
}

/** The member that makes an object a reference, `ref` or `var`: it is then never read as `{ value, enc }`. */
function refMember(v: unknown): "ref" | "var" | undefined {
  if (!isPlainObject(v)) return undefined;
  return Object.hasOwn(v, "ref") ? "ref" : Object.hasOwn(v, "var") ? "var" : undefined;
}

/** A kept variable cannot have the name of a number. */
function checkReserved(ctx: Ctx, name: unknown, path: string): void {
  if (typeof name === "string" && RESERVED_VARIABLE_NAMES.includes(name)) {
    badValue(ctx, path, "variable name", `'${name}' is a number, so it cannot name a variable`);
  }
}

/**
 * A register reference `{ ref: name }` (RECIPES-1.1.md section 2.4), whose existence and scope are checked later, or a
 * reference to a kept variable `{ var: name }`, which only a run can check.
 */
function checkRef(ctx: Ctx, v: unknown, path: string, member: "ref" | "var"): void {
  const fields = fieldsOf(ctx, v, path);
  if (fields === null) return;
  checkFields(ctx, fields, path, member === "ref" ? REF_FIELDS : VAR_FIELDS, [member]);
  if (member === "var") checkReserved(ctx, fields.get("var"), `${path}/var`);
  if (fields.has(member)) {
    checkMatches(
      ctx,
      fields.get(member),
      `${path}/${member}`,
      REGISTER_NAME_RE,
      REGISTER_NAME_CONSTRAINT,
      RECIPE_LIMITS.maxRegisterNameChars,
    );
  }
  if (fields.has("path")) {
    const given = fields.get("path");
    const at = `${path}/path`;
    if (checkString(ctx, given, at, VALUE_PATH_MAX_CHARS)) {
      const problem = checkValuePath(given);
      if (problem !== null) {
        err(ctx, "bad-value", at, `bad path at position ${problem.pos}: ${problem.why}`, {
          constraint: "value:get path",
          position: problem.pos,
        });
      }
    }
  }
}

/** Structural check of one parameter value: number, string, boolean, an encoded object or a reference. */
function checkParamShape(ctx: Ctx, v: unknown, path: string): void {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) typeIssue(ctx, path, "a finite number");
  } else if (typeof v === "string") {
    if (hasLoneSurrogate(v)) {
      badValue(ctx, path, "well-formed UTF-16", "the string contains a lone surrogate");
    }
  } else if (typeof v === "boolean") {
    // always fine
  } else if (refMember(v) !== undefined) {
    checkRef(ctx, v, path, refMember(v) as "ref" | "var");
  } else if (isPlainObject(v)) {
    checkEncoded(ctx, v, path, false);
  } else {
    typeIssue(ctx, path, "a number, string, boolean or {value, enc} object");
  }
}

/** The `params` object. Names that break the name pattern are reported here only when there is no catalogue. */
function checkParams(ctx: Ctx, v: unknown, path: string): Map<string, unknown> | null {
  const params = fieldsOf(ctx, v, path);
  if (params === null) return null;
  if (params.size > RECIPE_LIMITS.maxParamsPerStep) {
    err(ctx, "limit", path, `more than ${RECIPE_LIMITS.maxParamsPerStep} parameters`, {
      limit: "maxParamsPerStep",
      max: RECIPE_LIMITS.maxParamsPerStep,
    });
  }
  for (const [key, value] of params) {
    const keyPath = childPointer(path, key);
    if (!PARAM_NAME_RE.test(key)) {
      // With a catalogue the check against the op reports it as an unknown parameter.
      if (ctx.index === undefined) {
        badValue(ctx, keyPath, "propertyNames pattern", "not a valid parameter name");
      }
      continue;
    }
    checkParamShape(ctx, value, keyPath);
  }
  return params;
}

function checkHash(ctx: Ctx, v: unknown, path: string): void {
  if (typeof v !== "string") typeIssue(ctx, path, "a string");
  else if (!HASH_RE.test(v)) {
    badValue(ctx, path, "pattern ^[0-9a-f]{64}$", "a pin is 64 lowercase hex digits");
  }
}

// ---------------------------------------------------------------------------------------------
// Catalogue checks
// ---------------------------------------------------------------------------------------------

/** Canonical constraint text, as `constraintText` of `@forge/lang` writes it. */
function constraintText(c: Constraint): string {
  const bounds = (min: number | undefined, max: number | undefined): string => {
    if (min !== undefined && max !== undefined) return min === max ? `${min}` : `${min}..${max}`;
    if (min !== undefined) return `${min}..`;
    return max !== undefined ? `..${max}` : "";
  };
  const parts = [
    c.oneOf !== undefined ? c.oneOf.join("|") : bounds(c.min, c.max),
    c.lengthOneOf !== undefined ? c.lengthOneOf.join("|") : bounds(c.minLength, c.maxLength),
    c.pattern !== undefined ? `/${c.pattern}/` : "",
  ].filter((p) => p !== "");
  return parts.length === 0 ? "" : `[${parts.join(",")}]`;
}

function compareIntToBound(v: number | bigint, bound: number): number {
  if (typeof v === "number") return v < bound ? -1 : v > bound ? 1 : 0;
  if (!Number.isInteger(bound)) {
    const n = Number(v);
    return n < bound ? -1 : n > bound ? 1 : 0;
  }
  const b = BigInt(bound);
  return v < b ? -1 : v > b ? 1 : 0;
}

function intViolates(v: number | bigint, c: Constraint): boolean {
  if (c.min !== undefined && compareIntToBound(v, c.min) < 0) return true;
  if (c.max !== undefined && compareIntToBound(v, c.max) > 0) return true;
  return (
    c.oneOf !== undefined &&
    !c.oneOf.some((x) => Number.isInteger(x) && compareIntToBound(v, x) === 0)
  );
}

function numViolates(v: number, c: Constraint): boolean {
  if (c.min !== undefined && v < c.min) return true;
  if (c.max !== undefined && v > c.max) return true;
  return c.oneOf !== undefined && !c.oneOf.includes(v);
}

function lengthViolates(n: number, c: Constraint): boolean {
  if (c.minLength !== undefined && n < c.minLength) return true;
  if (c.maxLength !== undefined && n > c.maxLength) return true;
  return c.lengthOneOf !== undefined && !c.lengthOneOf.includes(n);
}

function hasRepeatedCodePoint(s: string): boolean {
  const seen = new Set<string>();
  for (const ch of s) {
    if (seen.has(ch)) return true;
    seen.add(ch);
  }
  return false;
}

/** Checks one parameter value against its `ParamSpec` (RECIPES.md section 3.4). */
function checkParamValue(ctx: Ctx, spec: ParamSpec, v: unknown, path: string): void {
  const name = clip(spec.name, 40);
  const bad = (reason: string, constraint?: string): void => {
    err(ctx, "bad-param", path, `parameter '${name}': ${reason}`, {
      param: name,
      reason,
      ...(constraint === undefined ? {} : { constraint }),
    });
  };
  const c = spec.constraint;
  const lengthCheck = (n: number): void => {
    if (c !== undefined && lengthViolates(n, c)) bad("length is out of range", constraintText(c));
  };
  switch (spec.type) {
    case "int": {
      let n: number | bigint;
      if (typeof v === "number") {
        if (!Number.isSafeInteger(v)) return bad("not a safe integer; use a decimal string");
        n = v;
      } else if (typeof v === "string") {
        if (!CANONICAL_INT_RE.test(v) || v === "-0") return bad("not a canonical decimal integer");
        n = BigInt(v);
      } else return bad("expected an integer");
      if (c !== undefined && intViolates(n, c)) bad("violates the constraint", constraintText(c));
      return;
    }
    case "num":
    case "number":
      if (typeof v !== "number" || !Number.isFinite(v)) return bad("expected a finite number");
      if (c !== undefined && numViolates(v, c)) bad("violates the constraint", constraintText(c));
      return;
    case "bool":
      if (typeof v !== "boolean") bad("expected true or false");
      return;
    case "str":
      if (typeof v !== "string") return bad("expected a string");
      lengthCheck(codePointLength(v));
      return;
    case "ext":
      // Kind-blind (RECIPES-1.2.md section 3.3): a string within the limit and nothing else. The text is the
      // kind's to check, in the baker; a lone surrogate was reported by the shape check.
      if (typeof v !== "string") return bad("expected a string");
      if (codePointLength(v) > RECIPE_LIMITS.maxExtChars) {
        bad("length is out of range", `length <= ${RECIPE_LIMITS.maxExtChars}`);
      }
      return;
    case "choice":
      if (typeof v !== "string") return bad("expected a string");
      if (spec.options === undefined || !spec.options.includes(v)) bad("not an option");
      return;
    case "charset":
      if (typeof v !== "string") return bad("expected a string");
      if (v === "") return bad("a charset is not empty");
      if (hasRepeatedCodePoint(v)) return bad("a charset has no repeated character");
      lengthCheck(codePointLength(v));
      return;
    case "regex":
      if (typeof v !== "string") return bad("expected a string");
      if (checkRegexSource(ctx, v, path)) lengthCheck(codePointLength(v));
      return;
    case "bytes": {
      if (typeof v !== "string") return bad("expected a hex string");
      const bytes = hexDecode(v);
      if (bytes === null) return bad("not a hex string");
      lengthCheck(bytes.length);
      return;
    }
    case "toggle":
    case "key": {
      if (!isPlainObject(v)) return bad("expected a {value, enc} object");
      const { value, enc } = v as { value: string; enc: "utf8" };
      if (!(spec.options ?? ENCODINGS).includes(enc)) return bad("enc is not allowed here");
      const bytes = tryDecodeEncoded(value, enc);
      if (bytes !== null) lengthCheck(bytes.length);
      return;
    }
    default:
      bad("unsupported parameter type");
  }
}

function checkOpAgainstCatalogue(
  ctx: Ctx,
  index: OpIndex,
  opName: string,
  params: Map<string, unknown> | null,
  hash: unknown,
  path: string,
  isTest: boolean,
): void {
  const entry = index.find(opName);
  const opPath = `${path}/op`;
  const vocab = opName.includes(":") ? opName.slice(0, opName.indexOf(":")) : undefined;
  const pack = vocab === undefined ? undefined : ctx.packs?.vocabs.get(vocab);
  if (pack !== undefined) ctx.packOp = true;
  if (entry === undefined) {
    if (vocab !== undefined && pack !== undefined && ctx.packs?.enabled.has(pack) !== true) {
      err(
        ctx,
        "pack-not-enabled",
        opPath,
        `the operation '${clip(opName, 60)}' is in a pack that is off`,
        { op: clip(opName), vocab: clip(vocab), pack: clip(pack) },
      );
      return;
    }
    err(ctx, "unknown-op", opPath, `unknown operation '${clip(opName, 60)}'`, { op: clip(opName) });
    return;
  }
  const op = entry.op;
  if (entry.alias) {
    add(ctx, "alias-used", "warning", opPath, `'${clip(opName, 60)}' is an alias of ${op.qname}`, {
      op: clip(opName),
      canonical: op.qname,
    });
  }
  if (isTest && op.output !== "bool") {
    err(ctx, "not-predicate", opPath, `${op.qname} does not return a bool`, {
      op: op.qname,
      output: op.output,
    });
  }
  const specs = new Map<string, ParamSpec>();
  for (const spec of op.params) specs.set(spec.name, spec);
  const slotParam = slotFamilyOf(op) === undefined ? undefined : op.slot;
  if (params !== null) {
    for (const [key, value] of params) {
      const keyPath = childPointer(`${path}/params`, key);
      const spec = specs.get(key);
      if (slotParam !== undefined && key === slotParam) {
        // The slot parameter's value is the lane, never a parameter (RECIPES-1.2.md section 4.5).
        err(ctx, "bad-slot", keyPath, `'${slotParam}' is a slot of ${op.qname}, not a parameter`, {
          reason: "slot-in-params",
          op: op.qname,
          slot: slotParam,
        });
      } else if (spec === undefined) {
        err(ctx, "unknown-param", keyPath, `${op.qname} has no parameter '${clip(key, 40)}'`, {
          param: clip(key, 40),
        });
      } else if (refMember(value) === undefined) {
        // A reference is checked at run time, at word entry (RECIPES-1.1.md section 2.5).
        checkParamValue(ctx, spec, value, keyPath);
      }
    }
  }
  for (const spec of op.params) {
    if (spec.name === slotParam) continue;
    if (spec.required && (params === null || !params.has(spec.name))) {
      err(
        ctx,
        "missing-param",
        childPointer(`${path}/params`, spec.name),
        `missing parameter '${spec.name}'`,
        {
          param: spec.name,
        },
      );
    }
  }
  if (typeof hash === "string" && ctx.pins !== "ignore" && hash !== op.hash) {
    // A pin that names an earlier hash that still counts is silent under every policy (RECIPES-1.2.md section 9.2).
    if (op.previousHashes?.includes(hash) === true) return;
    add(
      ctx,
      "hash-mismatch",
      ctx.pins === "strict" ? "error" : "warning",
      `${path}/hash`,
      `the pin of ${op.qname} differs from the catalogue`,
      { expected: op.hash, actual: hash },
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Slots (RECIPES-1.2.md section 5.2)
// ---------------------------------------------------------------------------------------------

type FamilyName = keyof typeof SLOT_FAMILIES;

/** The family of a catalogue op, or undefined when it is not a slot op (or names a slot parameter that has no family). */
function slotFamilyOf(op: CatalogueOpView): FamilyName | undefined {
  const name = op.slot;
  return name === "right" || name === "step" ? name : undefined;
}

const familyOfKey = (key: string): FamilyName =>
  key === "left" || key === "right" ? "right" : "step";

/** The family a `pipe` value belongs to: `base` is a base-and-step pipe, the others are binary. */
const familyOfPipe = (pipe: string): FamilyName => (pipe === "base" ? "step" : "right");

/** True iff the list has a step that is enabled and not a comment. Reads own data properties only. */
function hasEnabledStep(list: unknown): boolean {
  if (!Array.isArray(list)) return true; // already reported as a type issue
  for (let i = 0; i < list.length; i++) {
    const d = Object.getOwnPropertyDescriptor(list, i);
    if (d === undefined || !("value" in d) || !isPlainObject(d.value)) continue;
    const kind = Object.getOwnPropertyDescriptor(d.value, "kind")?.value as unknown;
    if (kind === "comment") continue;
    if (Object.getOwnPropertyDescriptor(d.value, "disabled")?.value === true) continue;
    return true;
  }
  return false;
}

/** The lane of a slot: its `steps` value, once the slot object itself has been checked. */
interface Lane {
  readonly slot: SlotName;
  readonly steps: unknown;
}

/**
 * The slot rules of one op step (the table of RECIPES-1.2.md section 5.2). Returns the lanes to validate, in document
 * order. A step with `mixed-slots`, `wrong-slots`, `not-slot-op` or a bad `pipe` gets no further slot issue, because the
 * family it meant is not known.
 */
function checkSlots(
  ctx: Ctx,
  fields: Map<string, unknown>,
  path: string,
  earlierStep: boolean,
): Lane[] {
  const opName = fields.get("op");
  const entry = typeof opName === "string" ? ctx.index?.find(opName) : undefined;
  const detailOp: Record<string, unknown> = typeof opName === "string" ? { op: clip(opName) } : {};
  const present = SLOT_KEYS.filter((k) => fields.has(k));
  if (present.length === 0) {
    if (entry !== undefined && slotFamilyOf(entry.op) !== undefined) {
      err(
        ctx,
        "missing-slot",
        path,
        `${entry.op.qname} needs its slots (${SLOT_KEYS.join(", ")})`,
        {
          reason: "no-slots",
          op: entry.op.qname,
        },
      );
    }
    return [];
  }
  const start = ctx.errors;

  let pipe: string | undefined;
  let pipeOk = true;
  if (fields.has("pipe")) {
    pipeOk = checkEnum(ctx, fields.get("pipe"), `${path}/pipe`, PIPE_VALUES);
    if (pipeOk) pipe = fields.get("pipe") as string;
  }

  const lanes: Lane[] = [];
  for (const slot of SLOT_NAMES) {
    if (!fields.has(slot)) continue;
    const slotPath = `${path}/${slot}`;
    const lane = fieldsOf(ctx, fields.get(slot), slotPath);
    if (lane === null) continue;
    checkFields(ctx, lane, slotPath, SLOT_FIELDS, ["steps"]);
    if (lane.has("steps")) lanes.push({ slot, steps: lane.get("steps") });
  }
  if (!pipeOk) return lanes;

  const families = new Set<FamilyName>();
  for (const slot of SLOT_NAMES) if (fields.has(slot)) families.add(familyOfKey(slot));
  if (pipe !== undefined) families.add(familyOfPipe(pipe));
  if (families.size > 1) {
    err(ctx, "bad-slot", path, "the keys of both slot families are present", {
      reason: "mixed-slots",
      ...detailOp,
    });
    return lanes;
  }
  const family = [...families][0] as FamilyName;

  if (entry !== undefined) {
    const own = slotFamilyOf(entry.op);
    const first = present[0] as string;
    if (own === undefined) {
      err(ctx, "bad-slot", `${path}/${first}`, `${entry.op.qname} has no slots`, {
        reason: "not-slot-op",
        op: entry.op.qname,
      });
      return lanes;
    }
    if (own !== family) {
      err(ctx, "bad-slot", `${path}/${first}`, `${entry.op.qname} takes other slots`, {
        reason: "wrong-slots",
        op: entry.op.qname,
        expected: SLOT_FAMILIES[own].slots.join(","),
      });
      return lanes;
    }
  }

  const slots = SLOT_FAMILIES[family].slots;
  if (pipe !== undefined && fields.has(pipe)) {
    err(
      ctx,
      "bad-slot",
      `${path}/${pipe}`,
      `the slot '${pipe}' is the piped one, so it is absent`,
      {
        reason: "piped-slot-present",
        slot: pipe,
        ...detailOp,
      },
    );
  }
  for (const slot of slots) {
    if (slot !== pipe && !fields.has(slot)) {
      err(ctx, "missing-slot", `${path}/${slot}`, `the slot '${slot}' needs a lane`, {
        slot,
        reason: "absent",
      });
    }
  }
  for (const lane of lanes) {
    if (!hasEnabledStep(lane.steps)) {
      err(
        ctx,
        "missing-slot",
        `${path}/${lane.slot}`,
        `the lane '${lane.slot}' has no enabled step`,
        { slot: lane.slot, reason: "empty" },
      );
    }
  }
  if (pipe === undefined && earlierStep && ctx.errors === start) {
    add(
      ctx,
      "unused-pipe",
      "warning",
      path,
      "this step has a lane in every slot, so the data above it is not used",
      detailOp,
    );
  }
  return lanes;
}

// ---------------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------------

/** An op step (`isTest` false) or the op test of an `if`; the fields are already known to be allowed. */
function validateOpLike(
  ctx: Ctx,
  fields: Map<string, unknown>,
  path: string,
  isTest: boolean,
  before: number,
): void {
  let opOk = false;
  if (fields.has("op")) opOk = checkQname(ctx, fields.get("op"), `${path}/op`);
  const params = fields.has("params")
    ? checkParams(ctx, fields.get("params"), `${path}/params`)
    : null;
  if (fields.has("hash")) checkHash(ctx, fields.get("hash"), `${path}/hash`);
  if (ctx.index !== undefined && ctx.errors === before && opOk) {
    checkOpAgainstCatalogue(
      ctx,
      ctx.index,
      fields.get("op") as string,
      params,
      fields.get("hash"),
      path,
      isTest,
    );
  }
}

/** True for an enabled step that is not a comment: what makes a later slot step's missing `pipe` worth a warning. */
function isEnabledStep(v: unknown): boolean {
  if (!isPlainObject(v)) return false;
  if (Object.getOwnPropertyDescriptor(v, "kind")?.value === "comment") return false;
  return Object.getOwnPropertyDescriptor(v, "disabled")?.value !== true;
}

function validateSteps(ctx: Ctx, value: unknown, path: string, depth: number): void {
  const list = elementsOf(ctx, value, path);
  if (list === null) return;
  let earlier = false;
  for (let i = 0; i < list.length && !ctx.done; i++) {
    if (list[i] === UNREADABLE) continue;
    validateStep(ctx, list[i], childPointer(path, i), depth, earlier);
    if (!earlier && isEnabledStep(list[i])) earlier = true;
  }
}

function validateIfTest(ctx: Ctx, value: unknown, path: string): void {
  const fields = fieldsOf(ctx, value, path);
  if (fields === null) return;
  const kind = fields.get("kind");
  if (kind === "regex") {
    checkFields(ctx, fields, path, REGEX_TEST_FIELDS, ["kind", "pattern"]);
    if (fields.has("pattern")) checkRegexSource(ctx, fields.get("pattern"), `${path}/pattern`);
    if (fields.has("flags")) checkFlags(ctx, fields.get("flags"), `${path}/flags`);
    if (fields.has("encoding")) {
      checkEnum(ctx, fields.get("encoding"), `${path}/encoding`, SECTION_ENCODINGS);
    }
  } else if (kind === "op") {
    const before = ctx.errors;
    checkFields(ctx, fields, path, OP_TEST_FIELDS, ["kind", "op"]);
    validateOpLike(ctx, fields, path, true, before);
  } else {
    err(ctx, "bad-kind", `${path}/kind`, "a test is a regex or an op", { value: echo(kind) });
  }
}

function validateStep(
  ctx: Ctx,
  value: unknown,
  path: string,
  depth: number,
  earlierStep: boolean,
): void {
  if (++ctx.steps > RECIPE_LIMITS.maxSteps) {
    err(ctx, "limit", path, `more than ${RECIPE_LIMITS.maxSteps} steps`, {
      limit: "maxSteps",
      max: RECIPE_LIMITS.maxSteps,
    });
    ctx.done = true;
    return;
  }
  if (depth > RECIPE_LIMITS.maxDepth) {
    err(ctx, "limit", path, `steps are nested deeper than ${RECIPE_LIMITS.maxDepth}`, {
      limit: "maxDepth",
      max: RECIPE_LIMITS.maxDepth,
    });
    return;
  }
  const fields = fieldsOf(ctx, value, path);
  if (fields === null) return;
  const kind = fields.get("kind");
  if (typeof kind !== "string" || !(STEP_KINDS as readonly string[]).includes(kind)) {
    err(
      ctx,
      "bad-kind",
      `${path}/kind`,
      "kind is not one of op, fork, subsection, if, repeat, comment, register, return",
      {
        ...(fields.has("kind") ? { value: echo(kind) } : {}),
      },
    );
    return;
  }
  const own = ctx.errors;
  /** Remembers that the step has an error of its own, before its children are validated. */
  const mark = (): void => {
    if (ctx.errors > own) ctx.errored.add(path);
  };
  switch (kind) {
    case "op": {
      const before = ctx.errors;
      checkFields(ctx, fields, path, OP_FIELDS, ["kind", "op"]);
      checkCommon(ctx, fields, path);
      validateOpLike(ctx, fields, path, false, before);
      const lanes = checkSlots(ctx, fields, path, earlierStep);
      mark();
      for (const lane of lanes) {
        validateSteps(ctx, lane.steps, `${path}/${lane.slot}/steps`, depth + 1);
      }
      return;
    }
    case "fork":
      checkFields(ctx, fields, path, FORK_FIELDS, ["kind", "split", "join", "steps"]);
      checkCommon(ctx, fields, path);
      if (fields.has("split")) checkEncoded(ctx, fields.get("split"), `${path}/split`, true);
      if (fields.has("join")) checkEncoded(ctx, fields.get("join"), `${path}/join`, false);
      mark();
      if (fields.has("steps")) validateSteps(ctx, fields.get("steps"), `${path}/steps`, depth + 1);
      return;
    case "register":
      if (++ctx.registers > RECIPE_LIMITS.maxRegisters) {
        err(ctx, "limit", path, `more than ${RECIPE_LIMITS.maxRegisters} registers`, {
          limit: "maxRegisters",
          max: RECIPE_LIMITS.maxRegisters,
        });
        ctx.done = true;
        return;
      }
      checkFields(ctx, fields, path, REGISTER_FIELDS, ["kind", "name", "steps"]);
      checkCommon(ctx, fields, path);
      if (fields.has("name")) {
        checkMatches(
          ctx,
          fields.get("name"),
          `${path}/name`,
          REGISTER_NAME_RE,
          REGISTER_NAME_CONSTRAINT,
          RECIPE_LIMITS.maxRegisterNameChars,
        );
      }
      if (fields.has("keep")) {
        if (fields.get("keep") !== true) {
          badValue(ctx, `${path}/keep`, "const true", "keep is true or left out");
        } else checkReserved(ctx, fields.get("name"), `${path}/name`);
      }
      mark();
      if (fields.has("steps")) validateSteps(ctx, fields.get("steps"), `${path}/steps`, depth + 1);
      return;
    case "return":
      checkFields(ctx, fields, path, RETURN_FIELDS, ["kind"]);
      checkCommon(ctx, fields, path);
      mark();
      return;
    case "subsection":
      checkFields(ctx, fields, path, SUBSECTION_FIELDS, ["kind", "pattern", "steps"]);
      checkCommon(ctx, fields, path);
      if (fields.has("pattern")) checkRegexSource(ctx, fields.get("pattern"), `${path}/pattern`);
      if (fields.has("flags")) checkFlags(ctx, fields.get("flags"), `${path}/flags`);
      if (fields.has("encoding")) {
        checkEnum(ctx, fields.get("encoding"), `${path}/encoding`, SECTION_ENCODINGS);
      }
      mark();
      if (fields.has("steps")) validateSteps(ctx, fields.get("steps"), `${path}/steps`, depth + 1);
      return;
    case "if":
      checkFields(ctx, fields, path, IF_FIELDS, ["kind", "test", "then"]);
      checkCommon(ctx, fields, path);
      if (fields.has("test")) validateIfTest(ctx, fields.get("test"), `${path}/test`);
      mark();
      if (fields.has("then")) validateSteps(ctx, fields.get("then"), `${path}/then`, depth + 1);
      if (fields.has("else")) validateSteps(ctx, fields.get("else"), `${path}/else`, depth + 1);
      return;
    case "repeat": {
      checkFields(ctx, fields, path, REPEAT_FIELDS, ["kind", "steps"]);
      checkCommon(ctx, fields, path);
      const hasTimes = fields.has("times");
      const hasUntil = fields.has("until");
      if (hasTimes) {
        checkInteger(ctx, fields.get("times"), `${path}/times`, 1, RECIPE_LIMITS.maxRepeat);
      }
      if (hasUntil && fields.get("until") !== "stable") {
        badValue(ctx, `${path}/until`, 'const "stable"', 'until must be "stable"');
      }
      if (fields.has("max")) {
        checkInteger(ctx, fields.get("max"), `${path}/max`, 1, RECIPE_LIMITS.maxRepeat);
      }
      if (hasTimes === hasUntil) {
        err(ctx, "exclusive", path, "a repeat has exactly one of times and until");
      } else if (fields.has("max") && !hasUntil) {
        err(ctx, "exclusive", `${path}/max`, "max goes with until");
      }
      mark();
      if (fields.has("steps")) validateSteps(ctx, fields.get("steps"), `${path}/steps`, depth + 1);
      return;
    }
    default:
      // comment
      checkFields(ctx, fields, path, COMMENT_FIELDS, ["kind", "text"]);
      if (fields.has("text")) {
        checkString(ctx, fields.get("text"), `${path}/text`, RECIPE_LIMITS.maxCommentChars);
      }
  }
}

// ---------------------------------------------------------------------------------------------
// The scope pass (RECIPES-1.1.md sections 2.3, 3.2 and 4.3)
// ---------------------------------------------------------------------------------------------

const UNKNOWN_REGISTER_TEXT: Readonly<Record<string, string>> = {
  "not-defined": "no register of this name is defined",
  "not-yet-defined": "the register is defined later, or is the register being defined",
  "out-of-scope": "the register is defined in a scope that does not contain this reference",
  disabled: "the register is defined only by disabled steps",
};

/**
 * After the structure and the catalogue: existence and scope of references, `duplicate-register`,
 * `bad-position` and `unreachable-step`. A step that already has an error is skipped, so a reference inside
 * a step with an unknown op gives `unknown-op` only.
 */
function validateScopes(ctx: Ctx, input: unknown): void {
  const scan = scanScopes(input, { skip: ctx.errored });
  for (const e of scan.events) {
    switch (e.t) {
      case "def": {
        const first = e.skipped ? undefined : findDuplicate(scan, e.def);
        if (first !== undefined) {
          err(
            ctx,
            "duplicate-register",
            `${e.def.path}/name`,
            `the register '${e.def.name}' is already defined`,
            { register: e.def.name, first: first.path },
          );
        }
        break;
      }
      case "ref": {
        const found = lookupRegister(scan, e.name, e.frames, e.disabled);
        if ("reason" in found) {
          err(
            ctx,
            "unknown-register",
            e.path,
            `unknown register '${e.name}': ${UNKNOWN_REGISTER_TEXT[found.reason] ?? found.reason}`,
            { register: e.name, reason: found.reason },
          );
        }
        break;
      }
      case "bad-position":
        err(
          ctx,
          "bad-position",
          e.path,
          e.slot === undefined
            ? "a return is valid only at the top of the pipeline and inside the branches of an if"
            : "a return is not valid inside a slot lane; put it after the step that owns the slot",
          {
            kind: "return",
            container: e.container,
            containerKind: e.containerKind,
            ...(e.slot === undefined ? {} : { slot: e.slot }),
          },
        );
        break;
      case "recur-position":
        err(
          ctx,
          "bad-position",
          e.path,
          "relix:recur is valid only inside the step lane of a base-and-step op",
          { kind: "relix:recur", reason: "outside-step-slot" },
        );
        break;
      case "unreachable":
        add(
          ctx,
          "unreachable-step",
          "warning",
          e.path,
          "this step can never run: an earlier return in the same list ends the pipeline",
          { after: e.after },
        );
        break;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Options (v1.4)
// ---------------------------------------------------------------------------------------------

/**
 * `options`: structure first (keys of the form `<pack-id>.<name>`, scalar values), then, with a catalogue, each key against
 * the options that the enabled packs declare. A key that a known pack declares while the pack is off is
 * `pack-not-enabled`, as an op of a pack that is off is; a key nobody declares is `unknown-option`; a value of the wrong
 * type or outside the choices is `bad-option`.
 */
function validateOptions(ctx: Ctx, value: unknown): void {
  const fields = fieldsOf(ctx, value, "/options");
  if (fields === null) return;
  if (fields.size > RECIPE_LIMITS.maxOptions) {
    err(ctx, "limit", "/options", `more than ${RECIPE_LIMITS.maxOptions} options`, {
      limit: "maxOptions",
      max: RECIPE_LIMITS.maxOptions,
    });
    return;
  }
  const declared = new Map(ctx.catalogue?.options?.map((o) => [o.key, o]));
  for (const [key, v] of fields) {
    const path = childPointer("/options", key);
    if (key.length > RECIPE_LIMITS.maxOptionKeyChars || !OPTION_KEY_RE.test(key)) {
      err(ctx, "bad-value", path, "an option key is <pack-id>.<name>, lower-kebab-case", {
        constraint: "pattern <pack-id>.<name>",
        key: clip(key, 40),
      });
      continue;
    }
    if (typeof v === "string") {
      if (hasLoneSurrogate(v) || codePointLength(v) > RECIPE_LIMITS.maxOptionValueChars) {
        badValue(
          ctx,
          path,
          `maxLength ${RECIPE_LIMITS.maxOptionValueChars}`,
          "the option value is too long",
        );
        continue;
      }
    } else if (typeof v === "number") {
      if (!Number.isFinite(v)) {
        typeIssue(ctx, path, "a finite number");
        continue;
      }
    } else if (typeof v !== "boolean") {
      typeIssue(ctx, path, "a string, a number or a boolean");
      continue;
    }
    if (ctx.catalogue === undefined) continue;
    const decl = declared.get(key);
    if (decl === undefined) {
      const pack = ctx.packs?.options?.get(key);
      if (pack !== undefined) {
        err(
          ctx,
          "pack-not-enabled",
          path,
          `the option '${clip(key, 60)}' is in a pack that is off`,
          {
            option: clip(key),
            pack: clip(pack),
          },
        );
      } else {
        err(ctx, "unknown-option", path, `unknown option '${clip(key, 60)}'`, {
          option: clip(key),
        });
      }
      continue;
    }
    if (decl.type === "toggle") {
      if (typeof v !== "boolean") {
        err(ctx, "bad-option", path, `the option '${key}' is a toggle: true or false`, {
          option: key,
          expected: "boolean",
        });
      }
    } else if (typeof v !== "string" || !(decl.choices ?? []).includes(v)) {
      err(
        ctx,
        "bad-option",
        path,
        `the option '${key}' is one of ${(decl.choices ?? []).join(", ")}`,
        {
          option: key,
          expected: "choice",
          choices: [...(decl.choices ?? [])],
        },
      );
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------------------------

function validateRoot(ctx: Ctx, input: unknown): void {
  const fields = fieldsOf(ctx, input, "");
  if (fields === null) return;
  checkFields(ctx, fields, "", ROOT_FIELDS, []);
  if (!fields.has("forge")) {
    err(ctx, "required", "/forge", "missing required field 'forge'", { field: "forge" });
  } else if (fields.get("forge") !== 1) {
    err(ctx, "bad-version", "/forge", "forge must be the integer 1", {
      value: echo(fields.get("forge")),
    });
  }
  if (fields.has("name")) checkString(ctx, fields.get("name"), "/name", RECIPE_LIMITS.maxNameChars);
  if (fields.has("description")) {
    checkString(ctx, fields.get("description"), "/description", RECIPE_LIMITS.maxDescriptionChars);
  }
  if (fields.has("catalogue")) {
    const before = ctx.errors;
    checkMatches(
      ctx,
      fields.get("catalogue"),
      "/catalogue",
      CATALOGUE_ID_RE,
      "pattern ^[0-9a-f]{16}$",
      16,
    );
    const id = fields.get("catalogue");
    if (ctx.errors === before && ctx.catalogue !== undefined && id !== ctx.catalogue.version) {
      add(
        ctx,
        "catalogue-mismatch",
        "warning",
        "/catalogue",
        "the pipeline was made with another catalogue",
        {
          recipe: id,
          current: ctx.catalogue.version,
        },
      );
    }
  }
  if (fields.has("options")) validateOptions(ctx, fields.get("options"));
  if (!fields.has("steps")) {
    err(ctx, "required", "/steps", "missing required field 'steps'", { field: "steps" });
  } else {
    validateSteps(ctx, fields.get("steps"), "/steps", 1);
  }
  // A recipe with a pack op is compared with no catalogue stamp: the version differs for each set of packs (8.5).
  if (ctx.packOp) {
    const at = ctx.issues.findIndex((i) => i.code === "catalogue-mismatch");
    if (at >= 0) ctx.issues.splice(at, 1);
  }
}

/**
 * Structural validation, plus catalogue checks when a catalogue is given. Never throws.
 * `ok` is true iff no issue is an error; `recipe` is then the input itself, typed.
 */
export function validateRecipe(
  input: unknown,
  catalogue?: CatalogueView,
  options?: ValidateOptions,
): ValidationResult {
  const ctx: Ctx = {
    issues: [],
    errors: 0,
    done: false,
    steps: 0,
    registers: 0,
    errored: new Set(),
    catalogue,
    index: catalogue === undefined ? undefined : opIndex(catalogue),
    pins: options?.pins ?? "warn",
    packs: options?.packs,
    packOp: false,
  };
  try {
    const failure = prewalk(input);
    if (failure !== null) {
      const detail: Record<string, unknown> = { limit: failure.limit };
      if (failure.max !== undefined) detail.max = failure.max;
      err(ctx, "limit", "", `the document exceeds a limit (${failure.limit})`, detail);
    } else {
      validateRoot(ctx, input);
      if (!ctx.done) validateScopes(ctx, input);
    }
  } catch {
    // A hostile object (a throwing Proxy, say) must not escape.
    ctx.issues.length = 0;
    ctx.errors = 1;
    ctx.issues.push({
      code: "type",
      severity: "error",
      path: "",
      message: "the input could not be read",
      detail: { expected: "plain JSON data" },
    });
  }
  return ctx.errors === 0
    ? { ok: true, recipe: input as Recipe, issues: ctx.issues }
    : { ok: false, issues: ctx.issues };
}
