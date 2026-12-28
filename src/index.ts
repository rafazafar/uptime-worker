import { dashboard } from "./dashboard.ts";
import { page } from "./page.ts";

type Env = { DB: D1Database; API_KEY?: string; POLL_SECONDS?: string };
type Target = { id: number; url: string; revision: number };
type Monitor = Target & {
  alias: string | null;
  paused: number;
  up: number | null;
  status: number | null;
  latency_ms: number | null;
  checked_at: number | null;
  last_down_at: number | null;
};

const headers = { "Cache-Control": "no-store" };
function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers });
}
function error(message: string, status: number) {
  return json({ error: message }, status);
}
function interval(env: Env) {
  return env.POLL_SECONDS === "60" ? 60000 : 30000;
}

async function check(db: D1Database, target: Target) {
  const start = Date.now();
  let status = null;
  try {
    const response = await fetch(target.url, {
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    status = response.status;
    await response.body?.cancel().catch(() => {});
  } catch {
    /* Network errors and timeouts have no HTTP status. */
  }
  const end = Date.now();
  const up = status !== null && status >= 200 && status < 400 ? 1 : 0;
  // Ignore a late result if the monitor changed or another round already finished.
  return db
    .prepare(
      `UPDATE monitors SET up=?, status=?, latency_ms=?, checked_at=?,
 last_down_at=CASE WHEN ?=0 THEN ? ELSE last_down_at END
 WHERE id=? AND revision=? AND paused=0 AND (checked_at IS NULL OR checked_at<?)`,
    )
    .bind(
      up,
      status,
      end - start,
      end,
      up,
      end,
      target.id,
      target.revision,
      start,
    );
}

export async function poll(db: D1Database) {
  const { results } = await db
    .prepare("SELECT id,url,revision FROM monitors WHERE paused=0")
    .all<Target>();
  const updates = [];
  for (let i = 0; i < results.length; i += 6) {
    updates.push(
      ...(await Promise.all(results.slice(i, i + 6).map((t) => check(db, t)))),
    );
  }
  if (updates.length) await db.batch(updates);
}

async function health(env: Env) {
  const { results } = await env.DB.prepare(
    "SELECT up,checked_at FROM monitors WHERE paused=0",
  ).all<Monitor>();
  const cutoff = Date.now() - interval(env) * 3;
  let up = 0,
    down = 0,
    stale = 0;
  for (const row of results) {
    if (!row.checked_at || row.checked_at < cutoff) stale++;
    else if (row.up) up++;
    else down++;
  }
  const status = down || stale ? "degraded" : up ? "ok" : "idle";
  return json({ status, up, down, stale }, status === "degraded" ? 503 : 200);
}

// Only select public fields. Never send a monitored URL to a visitor.
async function publicStatus(env: Env) {
  const { results } = await env.DB.prepare(
    "SELECT COALESCE(alias,'Site '||id) AS alias,paused,up,latency_ms,checked_at FROM monitors ORDER BY id",
  ).all<
    Pick<Monitor, "alias" | "paused" | "up" | "latency_ms" | "checked_at">
  >();
  const cutoff = Date.now() - 3 * interval(env);
  return json(
    results.map(({ alias, paused, up, latency_ms, checked_at }) => ({
      alias,
      status: paused
        ? "paused"
        : !checked_at
          ? "pending"
          : checked_at < cutoff
            ? "stale"
            : up
              ? "up"
              : "down",
      latency_ms,
      checked_at,
    })),
  );
}

function normalize(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) return;
  try {
    const u = new URL(value);
    if (!["https:", "http:"].includes(u.protocol) || u.username || u.password)
      return;
    const name = u.hostname.replace(/\.$/, "");
    if (
      !name.includes(".") ||
      /^[\d.]+$/.test(name) ||
      /(^|\.)(localhost|local|internal)$/.test(name)
    )
      return;
    u.hash = "";
    return u.href;
  } catch {
    return;
  }
}

async function manage(req: Request, env: Env, id?: string) {
  const db = env.DB;
  if (!env.API_KEY) return error("Set the API_KEY secret first.", 503);
  const enc = new TextEncoder();
  const actual = enc.encode(req.headers.get("Authorization") ?? "");
  const expected = enc.encode("Bearer " + env.API_KEY);
  if (
    actual.length !== expected.length ||
    !crypto.subtle.timingSafeEqual(actual, expected)
  )
    return error("Invalid API key.", 401);
  if (!id && req.method === "GET") {
    const { results } = await db
      .prepare("SELECT * FROM monitors ORDER BY id")
      .all<Monitor>();
    return json(
      results.map(({ revision, paused, up, ...rest }) => ({
        ...rest,
        alias: rest.alias ?? "Site " + rest.id,
        paused: !!paused,
        up: up === null ? null : !!up,
      })),
    );
  }
  if (id && req.method === "DELETE") {
    const result = await db
      .prepare("DELETE FROM monitors WHERE id=?")
      .bind(Number(id))
      .run();
    return result.meta.changes
      ? json({ deleted: true })
      : error("Monitor not found.", 404);
  }
  if (req.method !== (id ? "PATCH" : "POST"))
    return error("Method not allowed.", 405);
  const body = await req
    .json<{ url?: unknown; paused?: unknown; alias?: unknown }>()
    .catch(() => null);
  const rename = body?.alias !== undefined;
  const alias = typeof body?.alias === "string" ? body.alias.trim() : "";
  if (
    rename &&
    (typeof body?.alias !== "string" ||
      alias.length > 48 ||
      !/^[\p{L}\p{M}\p{N} &()_'’-]*$/u.test(alias))
  )
    return error(
      "Use a public name up to 48 characters without domains or links.",
      400,
    );
  if (id) {
    if (
      (!rename || body?.paused !== undefined) &&
      typeof body?.paused !== "boolean"
    )
      return error("Set an alias or a boolean paused value.", 400);
    const pause =
      typeof body?.paused === "boolean" ? Number(body.paused) : null;
    const row = await db
      .prepare(
        "UPDATE monitors SET alias=CASE WHEN ? THEN ? ELSE alias END,paused=COALESCE(?,paused),revision=revision+? WHERE id=? RETURNING id",
      )
      .bind(
        Number(rename),
        alias || null,
        pause,
        Number(pause !== null),
        Number(id),
      )
      .first();
    return row ? json(row) : error("Monitor not found.", 404);
  }
  const url = normalize(body?.url);
  if (!url)
    return error("Use a public HTTP or HTTPS domain without credentials.", 400);
  const limit = 20;
  const row = await db
    .prepare(
      `INSERT INTO monitors(url,alias) SELECT ?,? WHERE (SELECT count(*) FROM monitors) < ?
 ON CONFLICT(url) DO NOTHING RETURNING id,url`,
    )
    .bind(url, alias || null, limit)
    .first();
  return row
    ? json(row, 201)
    : error("Duplicate URL or monitor limit reached (" + limit + ").", 409);
}

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    try {
      if (req.method === "GET" && path === "/health") return await health(env);
      if (req.method === "GET" && path === "/api/status")
        return await publicStatus(env);
      if (req.method === "GET" && (path === "/" || path === "/admin"))
        return new Response(path === "/" ? dashboard : page, {
          headers: {
            ...headers,
            "Content-Type": "text/html; charset=utf-8",
            "Referrer-Policy": "no-referrer",
            "Content-Security-Policy":
              "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
          },
        });
      const match = /^\/api\/monitors(?:\/([1-9]\d{0,14}))?$/.exec(path);
      return match
        ? await manage(req, env, match[1])
        : error("Not found.", 404);
    } catch {
      return error("Service unavailable.", 503);
    }
  },
  async scheduled(event, env) {
    const start = Date.now();
    await poll(env.DB);
    if (interval(env) === 30000) {
      const delay = start + 30000 - Date.now();
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
      await poll(env.DB);
    }
  },
} satisfies ExportedHandler<Env>;
