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
 * The bake worker entry of the app (PACKS.md section 4.3): the Web Worker that `web-baker.ts` creates. It is
 * `@forge/worker`'s own entry plus the pack loader: core's vocabulary sources, the generated registry of the packs
 * of this build, and `createPackLoader` joining them. Import it with Vite's `?worker`, never `?worker&inline`.
 */
import { createViteProvider } from "@forge/ops/vite";
import { createPackLoader } from "@forge/packs";
import { attachBakerCore, createBakerCore } from "@forge/worker";
import type { ClientMessage } from "@forge/worker";
import { WORKER_PACKS } from "./worker-packs.generated.js";

// The app compiles with the DOM library, where `self` is a Window; in the worker it is the worker's global scope.
const scope = self as unknown as { postMessage(message: unknown, transfer?: ArrayBuffer[]): void };

let handler: ((message: ClientMessage) => void) | undefined;

attachBakerCore(
  {
    postMessage: (message, transfer) => scope.postMessage(message, transfer),
    onMessage: (h) => {
      handler = h;
    },
  },
  createBakerCore({
    packLoader: createPackLoader({ core: createViteProvider(), packs: WORKER_PACKS }),
    hardKill: true,
  }),
);

self.addEventListener("message", (event) => handler?.(event.data as ClientMessage));
