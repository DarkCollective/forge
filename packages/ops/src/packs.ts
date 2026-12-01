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
 * Pack support in the vocabulary layer (PACKS.md sections 4.2 and 4.3): the error that a refused pack
 * list or a failed pack load is reported with, the provider a pack's worker entry builds from its own
 * globs, and the types that a pack's worker entry and the baker share.
 *
 * Nothing here touches the file system: the Node provider of a pack is `createNodePackProvider` in
 * `@forge/ops/node`. `createCompositeProvider` is in bundle.ts.
 */
import type { ExtKind, ForgeRuntime, Limits } from "@forge/lang";
import type { Catalogue, PrimitiveModule, SourceFile, VocabSourceProvider } from "./types.js";

/** The `detail.reason` values of an `init` that fails because of packs (PACKS.md section 4.2). */
export type PackInitReason =
  "unknown-pack" | "pack-closure" | "unknown-vocab" | "pack-load" | "pack-kinds" | "pack-conflict";

/**
 * A pack list or a pack that the baker refuses. The worker turns it into an `init-error` with code
 * `E_PROTOCOL`, `detail.reason` = `reason` and the rest of `detail` (PACKS.md section 4.2).
 */
export class PackInitError extends Error {
  readonly reason: PackInitReason;
  readonly detail: Readonly<Record<string, unknown>>;

  constructor(
    reason: PackInitReason,
    message: string,
    detail: Readonly<Record<string, unknown>> = {},
    options?: { readonly cause?: unknown },
  ) {
    super(message, options);
    this.name = "PackInitError";
    this.reason = reason;
    this.detail = Object.freeze({ ...detail });
  }
}

/** Two providers claim one vocabulary file or one primitive module, or two packs one kind. Reason `pack-conflict`. */
export class PackConflictError extends PackInitError {
  constructor(message: string, detail: Readonly<Record<string, unknown>>) {
    super("pack-conflict", message, detail);
    this.name = "PackConflictError";
  }
}

/** What a bake gives a pack's hook (PACKS.md section 4.5; R13 refines it). */
export interface BakeContext {
  readonly signal: AbortSignal;
  /** The per-bake shared flag of RECIPES.md section 8.5 layer 2, or null. */
  readonly abortFlag: Int32Array | null;
  /** The effective limits (RECIPES.md section 8.6). */
  readonly limits: Limits;
  /** Epoch milliseconds, or null when the bake has no time limit. */
  readonly deadlineAt: number | null;
}

/** One input of the step whose parameter is checked (UI-TOOLKIT.md section 3.4): its name and, when known, its columns. */
export interface ExtCheckInput {
  readonly name: string;
  readonly schema?: readonly { readonly name: string; readonly type: string }[];
}

/** The generic `ext.check` request (TOOLKIT.md X5; UI-TOOLKIT.md section 3.5): the text of an `ext` parameter of `kind`. */
export interface ExtCheckRequest {
  readonly kind: string;
  readonly text: string;
  /** The qualified name of the step's op, and the parameter's name. */
  readonly op: string;
  readonly param: string;
  readonly inputs?: readonly ExtCheckInput[];
}

/**
 * The answer of a kind's checker. `unavailable` means the check could not run (the engine is not loaded, a bake is
 * running, no checker): the page then shows nothing. A position is 1-based, in code points.
 */
export type ExtCheckAnswer =
  | { readonly status: "ok" }
  | {
      readonly status: "invalid";
      readonly message: string;
      readonly line?: number;
      readonly column?: number;
    }
  | { readonly status: "unavailable"; readonly reason: string };

/**
 * What a pack's `onStepOutput` hook is told about a value a step left (R8). `paths` are the JSON pointers of the steps that
 * ended with it (a container and its last child end together).
 */
export interface StepOutputContext {
  readonly paths: readonly string[];
}

/** The generic `ext.count` request (RELIX.md RQ2): the rows of the `kind` value that the step at `path` left in the last bake. */
export interface ExtCountRequest {
  readonly kind: string;
  /** JSON pointer of the step. */
  readonly path: string;
}

/** What a kind's counter is given: the way to stop it and the bounds it runs under. */
export interface ExtCountContext {
  /** The shared flag of a cancel (nonzero at index 0 means stop), or null when the page cannot share one. */
  readonly abortFlag: Int32Array | null;
  /** The effective limits of an untrusted bake (RECIPES.md section 8.6), which the count is held to. */
  readonly limits: Limits;
  /** Epoch milliseconds by which the count must have ended. */
  readonly deadlineAt: number;
}

/**
 * The answer of a kind's counter. `failed` is a count that ran and was stopped or refused (`code` is an error code such as
 * `E_LIMIT_TIME` or `E_ABORTED`); `unavailable` is a count that could not run (no counter, no value remembered, a bake running).
 */
export type ExtCountAnswer =
  | { readonly status: "ok"; readonly rows: number }
  | { readonly status: "failed"; readonly code: string; readonly message: string }
  | { readonly status: "unavailable"; readonly reason: string };

/**
 * The generic `ext.view` request (RELIX.md section 9.1): a pack prints a text form of the recipe, in the Worker that already
 * holds its engine. `payload` is JSON text that the pack and its page agree on (the recipe, the options, the tabs the text
 * may need); the protocol bounds its length, and what is in it is the pack's to read.
 */
export interface ExtViewRequest {
  readonly kind: string;
  readonly payload: string;
}

/** What a text form leaves out, with the recipe steps it is about. */
export interface ExtViewNote {
  readonly message: string;
  readonly paths: readonly string[];
}

/**
 * The answer of a pack's viewer. `failed` is a text that could not be made (the pack's message); `unavailable` is a request
 * that could not run (no viewer, a bake running, no worker yet).
 */
export type ExtViewAnswer =
  | { readonly status: "ok"; readonly text: string; readonly notes: readonly ExtViewNote[] }
  | { readonly status: "failed"; readonly message: string; readonly notes: readonly ExtViewNote[] }
  | { readonly status: "unavailable"; readonly reason: string };

/** What `WorkerPack.activate` receives once the runtime is assembled and the catalogue is built. */
export interface WorkerPackHost {
  readonly runtime: ForgeRuntime;
  /** The baker's catalogue: loaded core plus the enabled packs. */
  readonly catalogue: Catalogue;
  readonly enabledPacks: readonly string[];
  /** Called at the start of every bake. Returns a function that runs at its end. */
  onBake(start: (bake: BakeContext) => (() => void) | void): void;
  /** Registers the checker of an `ext` kind, answered to `ext.check` requests. It must not load what it does not have. */
  onExtCheck?(
    kind: string,
    check: (request: ExtCheckRequest) => ExtCheckAnswer | Promise<ExtCheckAnswer>,
  ): void;
  /**
   * Registers a hook for the values of `kind` that steps leave (R8). The worker awaits it before it takes the step's output
   * information, so the kind's `schema(payload)` may read what the hook made ready. The hook may load code (it runs only
   * when a value of the kind exists), and an error from it is ignored. It is not charged to the step's time.
   */
  onStepOutput?(
    kind: string,
    prepare: (payload: unknown, context: StepOutputContext) => void | Promise<void>,
  ): void;
  /** Registers the counter of a kind, answered to `ext.count` requests. It runs an engine call, so it must honour its context. */
  onExtCount?(
    kind: string,
    count: (
      request: ExtCountRequest,
      context: ExtCountContext,
    ) => ExtCountAnswer | Promise<ExtCountAnswer>,
  ): void;
  /** Registers the viewer of a kind, answered to `ext.view` requests. It may load the pack's lazy code (the engine). */
  onExtView?(
    kind: string,
    view: (request: ExtViewRequest) => ExtViewAnswer | Promise<ExtViewAnswer>,
  ): void;
}

/** What a pack's worker entry default-exports (PACKS.md section 4.5). */
export interface WorkerPack {
  readonly packApi: number;
  /** The pack's vocabulary sources: `createPackProvider({ fth, prims })`. */
  readonly provider: VocabSourceProvider;
  /** Register every kind in the manifest, once, through `register`. Idempotent. */
  registerKinds(register: (kind: ExtKind<unknown>) => void): void;
  /** Optional. Runs after the runtime is assembled and the catalogue is built. */
  activate?(host: WorkerPackHost): void | Promise<void>;
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/**
 * The provider of a pack, from the pack's own globs (PACKS.md section 4.3). The worker entry of the pack calls it with
 * `import.meta.glob("../vocab/*.fth", { query: "?raw", import: "default", eager: true })` and
 * `import.meta.glob("./prims/*.ts")`, so the globs live in the pack and Vite transforms them there. A primitive
 * module is named by its file name without the extension; declaration files and tests are skipped. Two files that
 * name one vocabulary throw `PackConflictError`.
 */
export function createPackProvider(globs: {
  readonly fth: Readonly<Record<string, string>>;
  readonly prims: Readonly<Record<string, () => Promise<PrimitiveModule>>>;
}): VocabSourceProvider {
  const files = new Map<string, SourceFile>();
  for (const [path, text] of Object.entries(globs.fth)) {
    const name = baseName(path);
    if (files.has(name)) {
      throw new PackConflictError(`two vocabulary files named '${name}'`, {
        vocab: name.replace(/\.fth$/, ""),
      });
    }
    files.set(name, { name, text });
  }
  const sorted = [...files.values()].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const loaders = new Map<string, () => Promise<PrimitiveModule>>();
  for (const [path, load] of Object.entries(globs.prims)) {
    const file = baseName(path);
    if (file.endsWith(".d.ts") || file.includes(".test.")) continue;
    const dot = file.lastIndexOf(".");
    const vocab = dot < 0 ? file : file.slice(0, dot);
    if (loaders.has(vocab)) {
      throw new PackConflictError(`two primitive modules for vocabulary '${vocab}'`, { vocab });
    }
    loaders.set(vocab, load);
  }
  return {
    fthFiles(): Promise<readonly SourceFile[]> {
      return Promise.resolve(sorted);
    },
    primitiveLoaders(): Readonly<Record<string, () => Promise<PrimitiveModule>>> {
      return Object.fromEntries(loaders);
    },
  };
}
