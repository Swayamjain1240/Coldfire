# Benchmarks (measured)

Real numbers from `npm run bench` (`scripts/bench.mjs`). No estimated or made-up values.

## Run environment

| Item | Value |
|---|---|
| Date (UTC) | 2026-12-19 |
| Machine | AMD Ryzen 7 7445HS, 12 CPUs, 16 GB RAM, Windows_NT 10.0.26300 |
| Runtime | Node v22.23.1 |
| Data | Local Postgres and Redis in Docker |
| Mail | Test mode ON. No mail was sent |

## Production build (2026-12-19 06:08 UTC)

Server: `next start` (production build, `NODE_ENV=production`) on `http://127.0.0.1:3000`.
Local `.env` has `APP_URL=http://127.0.0.1:3000`, and production mode requires `https://`.
For this local test only, the server started with `APP_URL=https://127.0.0.1:3000` and the bench sent a matching `Origin` header (`BENCH_ORIGIN`). No config file was changed. In a real deployment a proxy terminates TLS.

| Endpoint | Requests | Concurrency | Errors | Throughput | p50 | p95 | p99 | Max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `GET /api/health` (web + Postgres ping) | 100 | 5 | 0 | 195.4 req/s | 24.84 ms | 34.59 ms | 38.07 ms | 43.02 ms |
| `GET /api/auth/me` (session cookie + DB lookup) | 100 | 5 | 0 | 197.7 req/s | 24.24 ms | 33.33 ms | 38.06 ms | 38.61 ms |
| `GET /api/campaigns/[id]/contacts?limit=50` (200 contacts, cursor page) | 300 | 10 | 0 | 177.2 req/s | 54.59 ms | 68.57 ms | 71.83 ms | 72.69 ms |

One earlier production run had two ~2.1 s outliers (p99). Two runs after it had no outlier. The table shows the clean run.

## Dev server (2026-12-19 06:09 UTC)

Server: `npm start` (Next.js dev server) on `http://127.0.0.1:3000`.

| Endpoint | Requests | Concurrency | Errors | Throughput | p50 | p95 | p99 | Max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `GET /api/health` | 100 | 5 | 0 | 39.2 req/s | 125.75 ms | 143.13 ms | 159.31 ms | 160.05 ms |
| `GET /api/auth/me` | 100 | 5 | 0 | 37.7 req/s | 125.26 ms | 168.88 ms | 226.64 ms | 232.60 ms |
| Contacts page (200 contacts, limit 50) | 300 | 10 | 0 | 32.9 req/s | 292.79 ms | 338.08 ms | 360.13 ms | 2375.44 ms |

Before the parallel-query change, the dev contacts page was 314.14 ms p50, 386.16 ms p95, 417.34 ms p99 at 30.7 req/s. Dev-server overhead is most of the time; production numbers above show the real app speed.

Notes:
- Request counts stay under the per-IP rate limits (120 per minute) so no request returns 429.
- `GET /api/health` also sends a `Server-Timing: db;dur=...` header. One sample showed `db;dur=4.5`.
- Results vary by machine and load. Run the same commands on your deployment to get your own numbers.

## How to repeat

Dev server:

```bash
npm start                 # terminal 1: web app + worker
docker compose exec -T redis redis-cli --scan --pattern 'rl:*' | xargs -r -n 1 docker compose exec -T redis redis-cli del
npm run bench             # terminal 2: prints the table
npm run bench -- --json   # same run, machine-readable JSON
```

Production build on this local machine (test-only `APP_URL` override):

```bash
npm run build
node -e "process.loadEnvFile('.env'); process.env.NODE_ENV='production'; process.env.APP_URL='https://127.0.0.1:3000'; const {spawnSync}=require('node:child_process'); spawnSync('npm',['run','start:web'],{stdio:'inherit',shell:true,env:process.env})"
BENCH_ORIGIN=https://127.0.0.1:3000 npm run bench
```

On a real https deployment, run `npm run bench` with `APP_URL` set to the site URL. No `BENCH_ORIGIN` is needed.

The script creates one fake user and 200 fake contacts (`@bench.example`), measures the three routes, then deletes the user and its test rows. Clear `rl:*` Redis keys first if you ran smoke tests or another benchmark in the last minute.
