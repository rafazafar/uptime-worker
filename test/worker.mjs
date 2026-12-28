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
  await db
    .prepare(
      "INSERT INTO monitors(id,url,up,checked_at,status) VALUES(-1,'https://seed.example/',0,100,502)",
    )
    .run();
  const migration = readFileSync("migrations/0002_outages.sql", "utf8");
  for (const statement of migration.trim().split(/\n\n/)) {
    await db.prepare(statement).run();
  }
  await db.prepare(readFileSync("migrations/0003_aliases.sql", "utf8")).run();
  const history = async () =>
    (await db.prepare("SELECT * FROM outages ORDER BY id").all()).results;
  const [seed] = await history();
  assert.equal(seed.already_down, 1);
  assert.equal(seed.detected_at, 100);
  await db
    .prepare("UPDATE monitors SET up=1, checked_at=200 WHERE id=-1")
    .run();
  assert.equal((await history())[0].recovered_at, 200);
  await db.prepare("DELETE FROM monitors WHERE id=-1").run();
  assert.deepEqual(await history(), []);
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
  const feed = async () =>
    (await request("/api/status", "GET", undefined, "")).json();
  const [monitor] = await (await request(path)).json();
  const route = path + "/" + monitor.id;
  assert.deepEqual(await feed(), [
    {
      alias: "Site " + monitor.id,
      status: "pending",
      latency_ms: null,
      checked_at: null,
    },
  ]);
  assert.equal(
    (await request(route, "PATCH", { alias: "example.org" })).status,
    400,
  );
  assert.equal(
    (await request(route, "PATCH", { alias: "Primary" }, "bad")).status,
    401,
  );
  assert.equal(
    (await request(route, "PATCH", { alias: "Primary" })).status,
    200,
  );
  assert.equal((await feed())[0].alias, "Primary");
  assert.ok(!JSON.stringify(await feed()).includes("example.org"));
  assert.ok(!(await (await request("/")).text()).includes("example.org"));
  await worker.scheduled();
  assert.equal((await feed())[0].status, "up");
  assert.equal(hits, process.env.TEST_INTERVAL === "30" ? 2 : 1);
  assert.equal((await health(200, "ok")).up, 1);
  if (process.env.TEST_INTERVAL === "30") return;
  status = 503;
  await worker.scheduled();
  assert.equal((await health(503, "degraded")).down, 1);
  const [m] = await (await request(path)).json();
  assert.equal(m.status, 503);
  assert.ok(m.last_down_at);
  assert.equal((await feed())[0].status, "down");
  const [outage] = await history();
  assert.equal(outage.detected_at, m.checked_at);
  assert.equal(outage.failure_status, 503);
  assert.equal(outage.recovered_at, null);
  status = 502;
  await worker.scheduled();
  assert.deepEqual(await history(), [outage]);
  const one = path + "/" + m.id;
  assert.equal((await request(one, "PATCH", { paused: true })).status, 200);
  await worker.scheduled();
  assert.equal((await feed())[0].status, "paused");
  assert.equal(hits, 3);
  assert.deepEqual(await history(), [outage]);
  await health(200, "idle");
  await request(one, "PATCH", { paused: false });
  status = 200;
  await worker.scheduled();
  const [closed] = await history();
  assert.ok(closed.recovered_at >= outage.detected_at);
  await worker.scheduled();
  assert.deepEqual(await history(), [closed]);
  status = 500;
  await worker.scheduled();
  assert.equal((await history()).length, 2);
  await db.prepare("UPDATE monitors SET checked_at=1").run();
  assert.equal((await health(503, "degraded")).stale, 1);
  assert.equal((await request(one, "DELETE")).status, 200);
  assert.deepEqual(await history(), []);
  assert.equal((await request(path, "POST", site)).status, 201);
  await worker.scheduled();
  assert.equal((await history())[0].failure_status, 500);
  assert.equal((await history())[0].already_down, 0);
});
