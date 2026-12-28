# Uptime Worker

Check up to 20 sites every 30 seconds with one Cloudflare Worker and one D1 database. The Worker keeps the latest result for each site and one record per outage. It has no runtime dependencies.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/rafazafar/uptime-worker)

## Setup

Use the button above. Select a new D1 database for `DB`. Set `API_KEY` to a long random secret, for example the output of `openssl rand -hex 32`. Use `npm run deploy` as the deploy command. It applies the database migration before it publishes the Worker.

Open `/admin`, enter the key and add a URL. The page keeps the key in memory until you reload or lock it. Without a key on the Worker, all management requests fail. The public health check stays available.

### Manual deployment

Use Node.js 24 and npm. Run these commands from the repository root.

```sh
npm ci
npx wrangler login
npx wrangler d1 create uptime-worker
```

Replace the zero value of `database_id` in `wrangler.jsonc` with the new database ID. Keep one binding named `DB`. Then run these commands and enter the key at the prompt.

```sh
npm run deploy
npx wrangler secret put API_KEY
```

## Public dashboard

Open `/` without a password. The page reads `GET /api/status` every 30 seconds. Each entry contains only `alias`, `status`, `latency_ms` and `checked_at`. Status values are `up`, `down`, `pending`, `stale` and `paused`. Paused monitors remain visible.

Use **Rename** in `/admin` to change a public alias. Choose a name that contains no private information. A blank alias restores the default name, such as **Site 1**. The management API accepts an optional `alias` on POST or PATCH, for example `{"alias":"Storefront"}`. Use up to 48 characters. Domain names and URLs are invalid.

Apply all D1 migrations before deploying this version. The dashboard does not need an API key.

## Public health check

`GET /health` reads D1. It does not contact the sites or disclose their URLs.

```json
{"status":"ok","up":3,"down":0,"stale":0}
```

| HTTP | Status | Condition |
| --- | --- | --- |
| 200 | ok | All active sites passed their latest check. |
| 200 | idle | No sites are active. |
| 503 | degraded | At least one active site failed, has no result or has a result older than three intervals. |
| 503 | Error response | The Worker could not read D1. |

Paused sites are excluded. A stale result counts only as stale. At the default interval, the cutoff is 90 seconds.

## Management API

Send `Authorization: Bearer <API_KEY>` over HTTPS. Keep the key on a trusted server. Anyone with the key can change all monitors.

| Method | Route | JSON body |
| --- | --- | --- |
| GET | `/api/monitors` | None. Returns all monitors and their latest results. |
| POST | `/api/monitors` | `{"url":"https://example.org/health"}` |
| PATCH | `/api/monitors/1` | `{"paused":true}` or `{"paused":false}` |
| DELETE | `/api/monitors/1` | None. Deletes the monitor and its result. |

Set `BASE_URL` to the Worker origin and load `API_KEY` from your secret manager.

```sh
curl -H "Authorization: Bearer $API_KEY" -H 'Content-Type: application/json' \
  -d '{"url":"https://example.org/health"}' "$BASE_URL/api/monitors"
curl -H "Authorization: Bearer $API_KEY" "$BASE_URL/api/monitors"
```

### Read from another Worker

Bind the same D1 database to a trusted Worker in the same account. That Worker needs no API key. The binding also permits writes.

```ts
const { results } = await env.DB.prepare(
  "SELECT id, url, up, status, latency_ms, checked_at, last_down_at FROM monitors WHERE paused = 0"
).all();
```

D1 stores flags as 0 or 1. The API returns booleans. Before the first check, `up` is null. Timestamps use Unix milliseconds. A timeout or network failure sets `up` to false and `status` to null.

## Outage history

D1 opens one record on the first failed check, including a failure on the first poll. The first successful check closes that record. Repeated failures and repeated successes only update the current monitor. The triggers run in the same transaction as the status change.

To upgrade an existing installation, apply the migrations to its D1 database with `npx wrangler d1 migrations apply DB --remote`. Use the configuration for that installation. The Worker code needs no change.

Read history from a trusted D1 binding with this query. Bind the monitor ID to the placeholder.

```sql
SELECT detected_at, failure_status, recovered_at, already_down
FROM outages WHERE monitor_id = ?
ORDER BY detected_at DESC LIMIT 50;
```

Times are Unix milliseconds. A null recovery time means no successful check has followed the failure. A null failure status means no HTTP response. If a site was down at migration, `already_down = 1` and `detected_at` holds the last available failed check. Earlier history is unavailable.

These times describe observations. A pause or a missed check can delay detection of recovery. Pausing keeps the record open. Deleting a monitor deletes its history.

## Check behavior

- Each minute, the Worker runs a check and starts a second round about 30 seconds later. Set `POLL_SECONDS` to `"60"` for one round per minute. Schedule times can vary.
- Each round sends up to six concurrent GET requests. Each request has a five-second timeout. The Worker checks the response headers and cancels the body.
- HTTP 200 through 399 count as up. The Worker does not follow redirects. Use the final URL to check the destination.
- Use public HTTP or HTTPS domain names. IP literals and embedded credentials are rejected. Do not put secrets in URLs. D1 stores the full URL, including its query string.
- The 20-site limit includes paused sites. Two full rounds use 40 external requests. Check the [Workers limits](https://developers.cloudflare.com/workers/platform/limits/) and [D1 quotas](https://developers.cloudflare.com/d1/platform/pricing/) for your account.

## Local use and tests

```sh
npm ci
cp .dev.vars.example .dev.vars
# Set API_KEY in .dev.vars before you start the Worker.
npm run db:local
npm run dev
```

Run `npm test` for type checks and local integration tests. Run `TEST_INTERVAL=30 npm test` to test two rounds with the actual timer. Both tests use local D1 and simulated site responses.
