# ADR 0002: Prisma tooling dependency overrides

Date: 2026-12-17
Status: Accepted

## Context

`npm audit` reported 4 high-severity issues after Phase 5:

- `deepmerge-ts < 8.0.0` (stack exhaustion on recursive objects, GHSA-ggr8-5vv4-36mx).
- `effect <= 3.22.0` (ReDoS in `Schema.TemplateLiteral`, GHSA-7589-6fvf-x4pw).

Both come from `@prisma/config`, which is used by the Prisma 6.19.3 CLI (`prisma`).
`@prisma/config@6.19.3` pins `deepmerge-ts@7.1.5` and `effect@3.21.0`.

`npm audit` offers only `prisma@7.10.1` as a fix. That is a breaking major upgrade
(new config file, client generator, driver adapter). A Prisma 7 upgrade is not needed
for this security fix.

## Decision

Keep Prisma at 6.19.3 (latest 6.x) and add root npm overrides in `package.json`:

```json
"overrides": {
  "deepmerge-ts": "8.0.2",
  "effect": "3.22.6"
}
```

`package-lock.json` was regenerated without a stale `node_modules` tree, so the
lock now resolves `deepmerge-ts@8.0.2` and `effect@3.22.6`.

Why this is safe:

- `@prisma/config` uses `deepmerge-ts` only through its `deepmerge` export. Version
  8.0.2 still exports `deepmerge` with the same call shape.
- `effect@3.22.6` is a patch in the same 3.x line as 3.21.0.
- The Prisma CLI only loads these packages during `prisma generate`,
  `prisma validate` and `prisma migrate`. They are not used by the running web app
  or worker (`@prisma/client` runtime code does not use them).

## Verification

- `npm audit` and `npm audit --omit=dev`: 0 vulnerabilities.
- `npm ci` from the new lock: pass.
- `npm run db:generate`, `prisma validate`, `prisma migrate status`: pass, schema up to date.
- `npm run lint`, `npm test` (78 pass), `npm run build`: pass.
- Smoke suites: `smoke:auth` 37, `smoke:phase3` 59, `smoke:worker` 44,
  `smoke:phase4` 34, `smoke:phase5` 49: all pass, 0 fail.
- `bash scripts/check-secrets.sh`: clean.

## Risk and fallback

An override can hide an API change in a dependency. If a future Prisma command
fails on `deepmerge-ts` or `effect`, remove the override and restore the old
lockfile entries, then plan a Prisma 7 upgrade as its own task. Do not run
`npm audit fix --force`.

## Related fix: web app reads the root `.env`

After `npm ci`, `next dev` stopped loading the monorepo root `.env` (Next loads
`.env` from `apps/web` only). `apps/web/next.config.mjs` now calls
`process.loadEnvFile` on the root `.env`. Node does not override existing
environment variables, so real production env vars still win. One `.env` stays
the source for web and worker.
