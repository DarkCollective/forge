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
 * The registry of parameter helpers (UI-TOOLKIT.md section 3.2) as far as packs need it: a lazy stub per kind that
 * loads the pack's page entry on first use, and the helper itself once it has loaded. The forms read `getHelper`.
 */
import type { ParamHelper } from "./page-types.js";

const helpers = new Map<string, ParamHelper>();
const loaders = new Map<string, () => Promise<ParamHelper>>();
const loading = new Map<string, Promise<ParamHelper | null>>();
const listeners = new Set<() => void>();

const KIND_RE = /^[a-z][a-z0-9-]{0,63}$/;

function notify(): void {
  for (const l of [...listeners]) l();
}

/** The helper of a kind when it has loaded, else `undefined` (the form then has no tier-1 check). */
export function getHelper(kind: string): ParamHelper | undefined {
  return helpers.get(kind);
}

/** True for a kind with a stub or a helper. */
export function hasHelper(kind: string): boolean {
  return helpers.has(kind) || loaders.has(kind);
}

/** Registers the stub of a kind: `load` imports the pack's page entry and returns the helper. */
export function registerHelperLoader(kind: string, load: () => Promise<ParamHelper>): void {
  if (!KIND_RE.test(kind)) throw new TypeError(`registerHelperLoader: bad kind '${kind}'`);
  loaders.set(kind, load);
}

/** Loads the helper of a kind, once. Resolves to null when there is none or the load failed (the form shows no check). */
export function loadHelper(kind: string): Promise<ParamHelper | null> {
  const ready = helpers.get(kind);
  if (ready !== undefined) return Promise.resolve(ready);
  const pending = loading.get(kind);
  if (pending !== undefined) return pending;
  const load = loaders.get(kind);
  if (load === undefined) return Promise.resolve(null);
  const promise = load().then(
    (helper) => {
      loading.delete(kind);
      helpers.set(kind, helper);
      notify();
      return helper;
    },
    () => {
      loading.delete(kind);
      return null;
    },
  );
  loading.set(kind, promise);
  return promise;
}

/** Forgets a kind's stub and helper (a pack was turned off). */
export function removeHelper(kind: string): void {
  helpers.delete(kind);
  loaders.delete(kind);
  loading.delete(kind);
  notify();
}

export function onHelpersChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Forgets everything. For tests. */
export function resetHelpers(): void {
  helpers.clear();
  loaders.clear();
  loading.clear();
  listeners.clear();
}
