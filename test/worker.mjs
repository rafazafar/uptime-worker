import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { buildSync } from "esbuild";

test("Monitor lifecycle and public health", async (t) => {
  const script = buildSync({
    entryPoints: ["src/index.ts"],
    bundle: true,
    format: "esm",
    write: false,
  }).outputFiles[0].text;
  let status = 200,
    hits = 0;
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: "test",
          modules: [{ type: "ESModule", path: "index.js", contents: script }],
          compatibilityDate: "2026-06-01",
          d1Databases: ["DB"],
          bindings: {
            API_KEY: "test-only",
            POLL_SECONDS: process.env.TEST_INTERVAL || "60",
          },
          outboundService: () => {
            hits++;
            return new Response("ok", { status });
          },
        },
      ],
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  await db.prepare(readFileSync("migrations/0001_monitors.sql", "utf8")).run();
  const worker = await mf.getWorker();
  const request = (path, method = "GET", body, key = "test-only") =>
    mf.dispatchFetch("http://localhost" + path, {
      method,
      headers: { Authorization: "Bearer " + key },
      body: JSON.stringify(body),
    });
  const path = "/api/monitors";
  const health = async (code, state) => {
    const res = await request("/health", "GET", undefined, "");
    assert.equal(res.status, code);
    const data = await res.json();
    assert.equal(data.status, state);
    assert.ok(!JSON.stringify(data).includes("example.org"));
    return data;
  };
  await health(200, "idle");
  assert.equal(
    (await request(path, "GET", undefined, "incorrect")).status,
    401,
  );
  for (const url of [
    "file:///etc",
    "http://localhost",
    "http://127.0.0.1",
    "https://user:pass@example.org",
  ])
    assert.equal((await request(path, "POST", { url })).status, 400);
  const site = { url: "https://example.org" };
  assert.equal((await request(path, "POST", site)).status, 201);
  assert.equal((await request(path, "POST", site)).status, 409);
  assert.equal((await health(503, "degraded")).stale, 1);
  await worker.scheduled();
  assert.equal(hits, process.env.TEST_INTERVAL === "30" ? 2 : 1);
  assert.equal((await health(200, "ok")).up, 1);
  if (process.env.TEST_INTERVAL === "30") return;
  status = 503;
  await worker.scheduled();
  assert.equal((await health(503, "degraded")).down, 1);
  const [m] = await (await request(path)).json();
  assert.equal(m.status, 503);
  assert.ok(m.last_down_at);
  const one = path + "/" + m.id;
  assert.equal((await request(one, "PATCH", { paused: true })).status, 200);
  await worker.scheduled();
  assert.equal(hits, 2);
  await health(200, "idle");
  await request(one, "PATCH", { paused: false });
  await db.prepare("UPDATE monitors SET checked_at=1").run();
  assert.equal((await health(503, "degraded")).stale, 1);
  assert.equal((await request(one, "DELETE")).status, 200);
  await health(200, "idle");
});
