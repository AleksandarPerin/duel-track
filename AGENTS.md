# DuelTrack — instructions for Codex

DuelTrack is a Magic: The Gathering tournament manager (npm workspaces):
`packages/server` (Fastify 5, Postgres, Redis), `packages/client` (React +
Vite PWA), `packages/shared` (types). Requirements: `docs/PRD-mtg-tournament-manager.md`.

Codex is used here as an **independent reviewer** of changes written by
another agent (Claude). Do not edit files unless explicitly asked.

The project's Definition of Done is the first section of `CLAUDE.md`; read
it and hold every change to it.

## Review guidelines

Be harsh and concrete. For each finding give severity (Critical / Major /
Minor), `file:line`, and a failure scenario (input or state → wrong result).
Do not pad the report; say so plainly if you find nothing.

Check in particular:

- **Authorization**: every tournament route must enforce the right role
  (organizer / assigned judge / stranger / anonymous). Public routes must not
  leak draft or registration-status tournaments (same 404 as not-found).
- **Concurrency**: check-then-act sequences need a transaction and the
  existing lock order (advisory lock → tournaments row → player rows).
- **Domain rules**: pairing, tiebreakers, byes and drops follow the Magic
  Tournament Rules (Appendix C). A test whose expected value comes only from
  the PRD, with no MTR section or real event as source, is a finding.
- **Tests**: server behaviour needs `app.inject()` tests against real
  Postgres (`*.int.test.ts`), including permission cases; UI flows need a
  committed Playwright test at 375px. Tests that cannot fail, or that pin
  values copied from the implementation, are findings.
- **Dependencies**: for version bumps, check changelogs for breaking changes
  that the build and tests would not catch (runtime behaviour, defaults,
  security settings such as CSRF, cookies, CORS, rate limits).
- Files over 500 lines, secrets or `.env` files in the diff, and claims in
  commit messages that the diff does not support.

## Commands

- `npm run build` — build all packages
- `npm test` — unit + integration tests (needs Postgres and Redis from
  `docker compose up -d`)
- `npm run test:coverage` — tests with per-package coverage floors
