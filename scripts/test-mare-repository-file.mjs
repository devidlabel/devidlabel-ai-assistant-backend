import assert from "node:assert/strict";
import {build} from "esbuild";
// Reading our own files: through the API with the token (needed once the repository is private), otherwise the public address.
const built = await build({entryPoints: ["src/mare-repository-file.ts"], bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent"});
const m = await import("data:text/javascript;base64," + Buffer.from(built.outputFiles[0].text).toString("base64"));
const calls = []; let apiStatus = 200;
globalThis.fetch = async (url, init) => { calls.push([url, init.headers.Authorization ?? null]); return new Response("{}", {status: url.startsWith("https://api.github.com") ? apiStatus : 200}); };
const api = "https://api.github.com/repos/devidlabel/devidlabel-ai-assistant-backend/contents/ops/autonomy-requests/a.json?ref=main", raw = "https://raw.githubusercontent.com/devidlabel/devidlabel-ai-assistant-backend/main/ops/autonomy-requests/a.json";
await m.fetchRepositoryFile({}, "ops/autonomy-requests/a.json", "t");
assert.deepEqual(calls.splice(0), [[raw, null]], "no token: as today");
await m.fetchRepositoryFile({GITHUB_OPERATIONS_TOKEN: "tok"}, "ops/autonomy-requests/a.json", "t");
assert.deepEqual(calls.splice(0), [[api, "Bearer tok"]], "with the token: only the API");
apiStatus = 404;
assert.equal((await m.fetchRepositoryFile({GITHUB_OPERATIONS_TOKEN: "tok"}, "ops/autonomy-requests/a.json", "t")).status, 404, "not there yet: the caller tries again");
calls.splice(0); apiStatus = 401;
assert.equal((await m.fetchRepositoryFile({GITHUB_OPERATIONS_TOKEN: "old"}, "ops/autonomy-requests/a.json", "t")).status, 200);
assert.deepEqual(calls.map(c => c[1]), ["Bearer old", null], "the token never goes to the public address");
console.log("repository file reader: 5 checks passed");
