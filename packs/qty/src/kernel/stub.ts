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
 * The placeholder behaviour of a kind whose work package has not landed. Each stub kind module throws this error from
 * every function the language might call, so a value of the kind can never be built by accident. The work package that
 * implements the kind (M3.1 `unitlib`, M3.2 `qty`) replaces its kind module and deletes its use of this helper; when
 * both have landed this file is deleted.
 */
import { ForgeError } from "@forge/lang";

/** The error of a stub: `E_INTERNAL` with a message that names the kind and the work package. */
export function notImplemented(kind: string, wp: string): ForgeError {
  return new ForgeError({
    code: "E_INTERNAL",
    message: `the '${kind}' kind is not implemented yet (work package ${wp})`,
    detail: { kind, workPackage: wp },
  });
}
