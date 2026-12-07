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

// A tiny static server for apps/web/dist that mimics production: every header of the CloudFront response-headers
// policy in infra/site.tf (the CSP, Permissions-Policy, HSTS, frame, referrer, cross-origin and cache headers are all
// read from there so the two cannot drift) and CloudFront's rewrite of directory URLs to
// index.html, with missing paths answered by /404.html with status 404.
//
//   node scripts/serve-prod.mjs [port] [--dist <dir>]
//
// `--dist` (or FORGE_SERVE_DIST) names the build to serve, relative to apps/web; the default is `dist`. The pack end-to-end
// test serves the build with internal packs (`internal/dist`, from `npm run build:internal`) with the same headers.
/* global console, process, URL */
import { createServer } from "node:http";
import { readFileSync, statSync, existsSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const webRoot = join(here, "..");
const siteTf = join(here, "..", "..", "..", "infra", "site.tf");

/** The CSP, read from the Terraform so the e2e suite tests what is deployed. Fails loudly. */
export function readCsp() {
  const text = readFileSync(siteTf, "utf8");
  const match = /^\s*csp\s*=\s*"([^"\n]+)"/m.exec(text);
  if (!match) throw new Error(`serve-prod: no csp = "..." local found in ${siteTf}`);
  return match[1];
}

/** The text of a `name { ... }` block (balanced braces) starting at `from`, or throws. */
function block(text, name, from = 0) {
  const open = new RegExp(`\\b${name}\\s*=?\\s*\\{`, "g");
  open.lastIndex = from;
  const m = open.exec(text);
  if (!m) throw new Error(`serve-prod: no ${name} { ... } block found in ${siteTf}`);
  let depth = 1;
  let i = m.index + m[0].length;
  const begin = i;
  for (; i < text.length && depth > 0; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}") depth--;
  }
  if (depth !== 0) throw new Error(`serve-prod: unbalanced ${name} block in ${siteTf}`);
  return text.slice(begin, i - 1);
}

function attr(text, name, what) {
  const m = new RegExp(`^\\s*${name}\\s*=\\s*(?:"([^"\\n]*)"|(\\S+))`, "m").exec(text);
  if (!m) throw new Error(`serve-prod: ${what ?? name} not found in ${siteTf}`);
  return m[1] ?? m[2];
}

/**
 * Every header the production response-headers policy sets, read from infra/site.tf: `{ default, assets }`, each a
 * header-name -> value map. Fails loudly if the Terraform no longer has the expected shape.
 */
export function readProductionHeaders() {
  const text = readFileSync(siteTf, "utf8");
  const locals = {
    csp: readCsp(),
    permissions_policy: attr(text, "permissions_policy", 'local "permissions_policy"'),
  };
  const policies = block(text, "response_headers_policies");
  const resource = block(text, 'resource\\s+"aws_cloudfront_response_headers_policy"\\s+"site"');
  const custom = block(resource, "custom_headers_config");
  const security = block(resource, "security_headers_config");

  const out = {};
  for (const kind of ["default", "assets"]) {
    const cacheControl = attr(block(policies, kind), "cache_control", `${kind} cache_control`);
    const headers = {};
    const items = /items\s*\{([^}]*)\}/g;
    let item;
    while ((item = items.exec(custom))) {
      const name = attr(item[1], "header");
      const raw = attr(item[1], "value", `value of ${name}`);
      const local = /^local\.(\w+)$/.exec(raw);
      if (local) {
        if (!(local[1] in locals)) throw new Error(`serve-prod: unknown local ${raw} for ${name}`);
        headers[name] = locals[local[1]];
      } else if (raw === "each.value.cache_control") headers[name] = cacheControl;
      else if (/^(local|each|var)\./.test(raw))
        throw new Error(`serve-prod: cannot resolve ${raw} for ${name}`);
      else headers[name] = raw;
    }
    headers["X-Frame-Options"] = attr(block(security, "frame_options"), "frame_option");
    headers["Referrer-Policy"] = attr(block(security, "referrer_policy"), "referrer_policy");
    block(security, "content_type_options");
    headers["X-Content-Type-Options"] = "nosniff";
    headers["Content-Security-Policy"] = locals.csp;
    // Browsers ignore Strict-Transport-Security over plain HTTP (this server is on localhost); it is sent only for
    // parity with production, where CloudFront serializes it in this order.
    const hsts = block(security, "strict_transport_security");
    if (attr(hsts, "include_subdomains") !== "true" || attr(hsts, "preload") !== "true")
      throw new Error("serve-prod: expected HSTS include_subdomains and preload to be true");
    headers["Strict-Transport-Security"] =
      `max-age=${attr(hsts, "access_control_max_age_sec")}; includeSubDomains; preload`;
    out[kind] = headers;
  }
  return out;
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

function resolveFile(dist, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const clean = normalize(decoded);
  const last = clean.split("/").pop() ?? "";
  const rel = clean.endsWith("/")
    ? clean + "index.html"
    : last.includes(".")
      ? clean
      : clean + "/index.html";
  const full = join(dist, rel);
  if (full !== dist && !full.startsWith(dist + sep)) return null;
  return existsSync(full) && statSync(full).isFile() ? full : null;
}

export function startServer(port, distDir = "dist") {
  const dist = resolve(webRoot, distDir);
  const headers = readProductionHeaders();
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    let file = resolveFile(dist, pathname);
    let status = 200;
    if (!file) {
      file = join(dist, "404.html");
      status = 404;
    }
    const policy = pathname.startsWith("/assets/") ? headers.assets : headers.default;
    res.writeHead(status, {
      "Content-Type": TYPES[extname(file)] ?? "application/octet-stream",
      ...policy,
    });
    if (req.method === "HEAD") res.end();
    else res.end(readFileSync(file));
  });
  server.listen(port, "127.0.0.1");
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const distAt = args.indexOf("--dist");
  const distDir =
    distAt >= 0 ? (args[distAt + 1] ?? "dist") : (process.env.FORGE_SERVE_DIST ?? "dist");
  const positional = args.filter((a, i) => !a.startsWith("--") && (distAt < 0 || i !== distAt + 1));
  const port = Number(process.env.PORT ?? positional[0] ?? 4783);
  if (!existsSync(join(resolve(webRoot, distDir), "index.html"))) {
    console.error(
      `serve-prod: apps/web/${distDir} is missing; run \`${distDir === "dist" ? "npm run build" : "npm run build:internal"}\` first`,
    );
    process.exit(1);
  }
  startServer(port, distDir);
  console.log(`serve-prod: http://127.0.0.1:${port}/ (${distDir})`);
}
