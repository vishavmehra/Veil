// Turns a gstack browser `state save <name>` file into a Playwright storageState file for the capture takes.
//
//   1. In the gstack browser (logged in to both sites), from the Veil checkout:  $B state save veil-film
//      gstack writes <git root of its working folder>/.gstack/browse-states/veil-film.json: { version: 1, savedAt, cookies,
//      pages }, where cookies come from Playwright's context.cookies() (browse/src/meta-commands.ts, case 'state').
//   2. node capture/state-from-gstack.mjs --name veil-film --out C:\veil-state\owner.json [--delete-source]
//      (or --from <path to the saved file> instead of --name)
//   3. node capture/take-support.mjs --state C:\veil-state\owner.json
//
// Only Atlassian cookies are kept. The output must be outside the repository. Nothing here prints a cookie value: only
// counts per domain. --delete-source removes gstack's plaintext copy once the new file is written.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const opt = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const fail = (m) => { console.error(`state-from-gstack: ${m}`); process.exit(1); };

// The main checkout holds every worktree, so a path under it is "in the repository" from any of them.
const repo = path.dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim());
const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
const inside = (p, dir) => { const r = path.relative(path.resolve(dir), path.resolve(p)); return r === "" || (!r.startsWith("..") && !path.isAbsolute(r)); };

const name = opt("name");
if (name !== undefined && !/^[a-zA-Z0-9_-]+$/.test(name)) fail("--name takes the same characters gstack allows (a-z, 0-9, _, -)");
const candidates = opt("from") ? [opt("from")] : name ? [repo, top].map((d) => path.join(d, ".gstack", "browse-states", `${name}.json`)) : [];
if (!candidates.length) fail("give --name <gstack state name> or --from <saved state file>");
const from = candidates.find((p) => fs.existsSync(p));
if (!from) fail(`no saved state at ${candidates.join(" or ")}. Run gstack's "state save ${name ?? "<name>"}" first`);

const out = opt("out");
if (!out) fail("--out <file outside the repository> is required");
if (inside(out, repo) || inside(out, top)) fail("--out must be outside the repository, so the session can never be committed");

let data;
try { data = JSON.parse(fs.readFileSync(from, "utf8")); } catch { fail("the saved state is not JSON"); }
if (!Array.isArray(data?.cookies)) fail("the saved state has no cookies array (expected gstack's state file, version 1)");

const ATLASSIAN = /(^|\.)(atlassian\.net|atlassian\.com|atlassian-dev\.net|atl-paas\.net)$/i;
const SAME_SITE = new Set(["Strict", "Lax", "None"]);
const cookies = data.cookies
  .filter((c) => c && typeof c.name === "string" && typeof c.value === "string" && typeof c.domain === "string" && ATLASSIAN.test(c.domain.replace(/^\./, "")))
  .map((c) => ({
    name: c.name, value: c.value, domain: c.domain, path: typeof c.path === "string" ? c.path : "/",
    expires: typeof c.expires === "number" ? c.expires : -1, httpOnly: Boolean(c.httpOnly), secure: Boolean(c.secure),
    sameSite: SAME_SITE.has(c.sameSite) ? c.sameSite : "Lax",
  }));
if (!cookies.length) fail("no Atlassian cookies in the saved state: log in to both sites in the gstack browser, then save again");

fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ cookies, origins: [] }), { mode: 0o600 });

const perDomain = {};
for (const c of cookies) perDomain[c.domain] = (perDomain[c.domain] ?? 0) + 1;
console.log(`wrote ${path.resolve(out)}: ${cookies.length} Atlassian cookies of ${data.cookies.length} (values not shown)`);
for (const [d, n] of Object.entries(perDomain).sort()) console.log(`  ${d}: ${n}`);
const expired = cookies.filter((c) => c.expires > 0 && c.expires * 1000 < Date.now()).length;
if (expired) console.log(`  ${expired} of them have expired; log in again and re-save if a take lands on a login page`);
if (argv.includes("--delete-source")) { fs.rmSync(from); console.log(`deleted gstack's plaintext copy ${from}`); }
else console.log(`gstack's plaintext copy is still at ${from}; delete it when done (or rerun with --delete-source)`);
