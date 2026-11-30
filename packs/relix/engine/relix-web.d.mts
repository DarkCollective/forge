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
 * The types of the relix-web module (engine/relix-web.mjs), written out from its API (relix-web README, RELIX.md section
 * 1.5). Every function takes strings and numbers and returns a string of JSON; no call throws. `setCancelFlag` shares the
 * per-bake flag with the engine's poll (RELIX.md section 8.2): `1` means stop.
 */
export interface RelixWebLimits {
  readonly maxInputCells?: number;
  readonly maxMaterializedRows?: number;
  readonly maxProcessedRows?: number;
  readonly maxFixpointRounds?: number;
  readonly timeoutMs?: number;
  readonly maxResultRows?: number;
  readonly maxFlRounds?: number;
  readonly maxFlCalls?: number;
}

export interface RelixWebRunOptions {
  readonly limit?: number;
  readonly asWritten?: boolean;
  readonly limits?: RelixWebLimits;
}

export interface RelixWeb {
  version(): string;
  versionInfo(): string;
  open(options?: { limits?: RelixWebLimits }): string;
  close(session: number): string;
  setLimits(session: number, limits: RelixWebLimits): string;
  cancel(session: number): string;
  registerTable(session: number, name: string, table: unknown): string;
  dropTable(session: number, name: string): string;
  tables(session: number): string;
  run(session: number, script: string, options?: RelixWebRunOptions | null): string;
  explain(session: number, script: string, options?: unknown): string;
  optimized(session: number, script: string, options?: unknown): string;
  schema(session: number, script: string): string;
  checkFragment(shape: string, text: string): string;
  print(text: string, options?: unknown): string;
  decompose(script: string): string;
  flConfigure(session: number, spec: unknown): string;
  flFill(session: number, entries: unknown): string;
  flClear(session: number): string;
  setCancelFlag(flag: Int32Array | null): void;
}

declare const relixWeb: RelixWeb;
export default relixWeb;
export const version: RelixWeb["version"];
export const versionInfo: RelixWeb["versionInfo"];
export const open: RelixWeb["open"];
export const close: RelixWeb["close"];
export const setLimits: RelixWeb["setLimits"];
export const cancel: RelixWeb["cancel"];
export const registerTable: RelixWeb["registerTable"];
export const dropTable: RelixWeb["dropTable"];
export const tables: RelixWeb["tables"];
export const run: RelixWeb["run"];
export const explain: RelixWeb["explain"];
export const optimized: RelixWeb["optimized"];
export const schema: RelixWeb["schema"];
export const checkFragment: RelixWeb["checkFragment"];
export const print: RelixWeb["print"];
export const decompose: RelixWeb["decompose"];
export const flConfigure: RelixWeb["flConfigure"];
export const flFill: RelixWeb["flFill"];
export const flClear: RelixWeb["flClear"];
export const setCancelFlag: RelixWeb["setCancelFlag"];
export { relixWeb };
