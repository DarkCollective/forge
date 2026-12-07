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

// Parity between the local production-like server and the CloudFront response-headers policy in infra/site.tf: every
// header the policy sets must be on every response (pages, hashed assets and 404s) with the identical value. Expected
// values are extracted here from the Terraform text with a reader independent of serve-prod's own parser, so a new
// header in site.tf that serve-prod does not send fails this test. The fixture build lives inside this directory,
// never in the system temporary directory, and is removed afterwards.
/* global fetch */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { startServer } from "./serve-prod.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const tf = readFileSync(join(here, "..", "..", "..", "infra", "site.tf"), "utf8");

/** The text between `marker` and the first later occurrence of `end` (or the end of the file). */
function between(text, marker, end) {
  const a = text.indexOf(marker);
  if (a < 0) throw new Error(`site.tf: ${marker} not found`);
  const b = end ? text.indexOf(end, a + marker.length) : -1;
  return text.slice(a, b < 0 ? undefined : b);
}

const quoted = (text, key) => new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`, "m").exec(text)?.[1];
const local = (name) => {
  const v = quoted(tf, name);
  if (v === undefined) throw new Error(`site.tf: local ${name} not found`);
  return v;
};

const resource = between(tf, 'resource "aws_cloudfront_response_headers_policy" "site"', "\n}\n");
const customBlock = between(resource, "custom_headers_config", "remove_headers_config");
const securityBlock = between(resource, "security_headers_config");

const cache = {};
for (const kind of ["default", "assets"]) {
  cache[kind] = quoted(between(tf, `${kind} = {`, "}"), "cache_control");
  if (!cache[kind]) throw new Error(`site.tf: cache_control of ${kind} not found`);
}

/** Header name -> expected value for one policy kind, from the custom_headers_config items. */
function customHeaders(kind) {
  const out = {};
  for (const m of customBlock.matchAll(/header\s*=\s*"([^"]+)"[\s\S]*?value\s*=\s*(.+)/g)) {
    const raw = m[2].trim();
    if (raw === "each.value.cache_control") out[m[1]] = cache[kind];
    else if (raw.startsWith("local.")) out[m[1]] = local(raw.slice(6));
    else if (raw.startsWith('"')) out[m[1]] = raw.slice(1, -1);
    else throw new Error(`site.tf: cannot resolve ${raw} for ${m[1]}`);
  }
  return out;
}

// The security_headers_config sub-blocks and the response header each becomes. A sub-block not listed here fails.
const SECURITY = {
  frame_options: ["X-Frame-Options", () => quoted(securityBlock, "frame_option")],
  referrer_policy: ["Referrer-Policy", () => quoted(securityBlock, "referrer_policy")],
  content_type_options: ["X-Content-Type-Options", () => "nosniff"],
  content_security_policy: ["Content-Security-Policy", () => local("csp")],
  strict_transport_security: [
    "Strict-Transport-Security",
    () => {
      const age = /access_control_max_age_sec\s*=\s*(\d+)/.exec(securityBlock)?.[1];
      expect(securityBlock).toMatch(/include_subdomains\s*=\s*true/);
      expect(securityBlock).toMatch(/preload\s*=\s*true/);
      return `max-age=${age}; includeSubDomains; preload`;
    },
  ],
};
const securitySubBlocks = [...securityBlock.matchAll(/^\s{4}(\w+) \{/gm)].map((m) => m[1]);

function expectedHeaders(kind) {
  const out = customHeaders(kind);
  for (const sub of securitySubBlocks) {
    if (!SECURITY[sub])
      throw new Error(`site.tf: security_headers_config.${sub} is not covered by this test`);
    out[SECURITY[sub][0]] = SECURITY[sub][1]();
  }
  return out;
}

describe("serve-prod header parity with infra/site.tf", () => {
  let dir;
  let server;
  let base;

  beforeAll(async () => {
    dir = mkdtempSync(join(here, ".fixtures-serve-prod-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "index.html"), "<!doctype html>");
    writeFileSync(join(dir, "404.html"), "not found");
    writeFileSync(join(dir, "assets", "a.js"), "export {};");
    server = startServer(0, dir);
    await new Promise((ok) => server.once("listening", ok));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(async () => {
    await new Promise((ok) => server.close(ok));
    rmSync(dir, { recursive: true, force: true });
  });

  test("site.tf has the headers this test expects to see", () => {
    expect([...securitySubBlocks].sort()).toEqual(Object.keys(SECURITY).sort());
    expect(Object.keys(customHeaders("default")).sort()).toEqual([
      "Cache-Control",
      "Cross-Origin-Embedder-Policy",
      "Cross-Origin-Opener-Policy",
      "Cross-Origin-Resource-Policy",
      "Permissions-Policy",
    ]);
    expect(cache.default).not.toBe(cache.assets);
  });

  test.each([
    ["/", 200, "default"],
    ["/assets/a.js", 200, "assets"],
    ["/missing/page", 404, "default"],
    ["/assets/missing.js", 404, "assets"],
  ])("%s answers %i with the %s policy headers", async (path, status, kind) => {
    const res = await fetch(base + path);
    expect(res.status).toBe(status);
    for (const [name, value] of Object.entries(expectedHeaders(kind))) {
      expect(res.headers.get(name), name).toBe(value);
    }
    // Everything the policy removes stays absent.
    expect(res.headers.has("server")).toBe(false);
    expect([...res.headers.keys()].filter((k) => k.startsWith("x-amz-"))).toEqual([]);
  });
});
