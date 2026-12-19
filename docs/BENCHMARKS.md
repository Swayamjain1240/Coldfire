# Benchmarks (measured)

Real numbers from `npm run bench` (`scripts/bench.mjs`). No estimated or made-up values.

## Run environment

| Item | Value |
|---|---|
| Date (UTC) | 2026-12-19T06:00:10Z |
| Machine | AMD Ryzen 7 7445HS, 12 CPUs, Windows_NT 10.0.26300 |
| Runtime | Node v22.23.1 |
| App server | Local Next.js dev server on `http://127.0.0.1:3000` (`npm start`) |
| Data | Local Postgres 16 and Redis 7 in Docker |
| Mail | Test mode ON. No mail was sent |

## Results

| Endpoint | Requests | Concurrency | Errors | Throughput | p50 | p95 | p99 | Max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `GET /api/health` (web + Postgres ping) | 100 | 5 | 0 | 36.2 req/s | 127.10 ms | 183.96 ms | 206.85 ms | 212.61 ms |
| `GET /api/auth/me` (session cookie + DB lookup) | 100 | 5 | 0 | 37.6 req/s | 127.65 ms | 167.18 ms | 174.77 ms | 179.74 ms |
| `GET /api/campaigns/[id]/contacts?limit=50` (200 contacts, cursor page) | 300 | 10 | 0 | 30.7 req/s | 314.14 ms | 386.16 ms | 417.34 ms | 2317.33 ms |

Notes:
- Sequential `curl` to `/api/health` took about 33 ms per request on the same dev server.
- The dev server runs route code and logging on each request. A production build with `next start` should be faster, but local `.env` uses `APP_URL=http://127.0.0.1:3000`, and the env check requires `https://` when `NODE_ENV=production`. These numbers are for the local dev server only.
- Request counts stay under the per-IP rate limits (120 per minute) so no request returns 429.
- The contacts max of 2317.33 ms is one outlier in the first concurrent burst. p95 and p99 show the normal range.

## How to repeat

```bash
npm start                 # terminal 1: web app + worker
docker compose exec -T redis redis-cli --scan --pattern 'rl:*' | xargs -r -n 1 docker compose exec -T redis redis-cli del
npm run bench             # terminal 2: prints the table above
npm run bench -- --json   # same run, machine-readable JSON
```

The script creates one fake user and 200 fake contacts (`@bench.example`), measures the three routes, then deletes the user and its test rows. Clear `rl:*` Redis keys first if you ran smoke tests or another benchmark in the last minute.
