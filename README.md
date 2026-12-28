# DuelTrack

[![CI](https://github.com/AleksandarPerin/duel-track/actions/workflows/ci.yml/badge.svg)](https://github.com/AleksandarPerin/duel-track/actions/workflows/ci.yml)

A web app for running Magic: The Gathering tournaments: player registration,
Swiss pairings, results entry and standings, aimed at local game stores and
independent tournament organizers who currently run events from spreadsheets.

The product requirements are in [docs/PRD-mtg-tournament-manager.md](docs/PRD-mtg-tournament-manager.md).

## Features

### In the app

- **Accounts and tournaments** — organizers create an account, sign in with email and create a tournament,
  with Swiss rounds and top cut suggested from the expected player count (MTR Appendix E).
- **Players** — the organizer adds walk-in players by name (email optional) and removes one before the start.
- **Sign-ups** — organizers open sign-ups and share the link, players register through it, and the organizer approves or rejects each one.
- **Running rounds** — start the tournament, Swiss pairings for each round with a round timer, results entry,
  close the round and pair the next.
- **Results and standings** — entered by the organizer or the tournament's judges, including draws, intentional
  draws and double losses. Tiebreakers (OMW%, GW%, OGW%) follow the Magic Tournament Rules, Appendix C; counting an
  intentional draw as 0-0-1 is a product decision where the rules are ambiguous (see the PRD changelog, v1.4).
- **Public page** — published standings and the round timer, served from a public JSON export endpoint.
- **Works offline** — the client is a PWA; results entered without a connection are queued and synced later.
- **Audit log** of organizer and judge actions: results, pairings, registrations, standings.

### API only so far (no screens yet)

Dropping a player mid-event, adding judges, CSV import of players, optional Google sign-in, standings pushed over
WebSockets, a printable pairings PDF, player profiles and head-to-head records, the tournament archive and
analytics, and API tokens for external tools.

Pairing is a maximum-weight matching (Edmonds' blossom algorithm) that avoids rematches and assigns byes.

## Stack

TypeScript throughout, as an npm-workspaces monorepo:

| Package | |
|---|---|
| `packages/server` | Fastify, PostgreSQL (`pg`, `node-pg-migrate`), Redis (`ioredis`), Zod |
| `packages/client` | React, React Router, Vite, `vite-plugin-pwa`, IndexedDB |
| `packages/shared` | Types and logic shared by both |

## Running locally

Needs Node 24 and Docker.

```bash
npm install
npm run docker:up                     # Postgres 16 + Redis 7
cp .env.example .env                  # then set the two JWT secrets
set -a; . ./.env; set +a              # the server reads its config from the environment
npm run migrate -w @dueltrack/server
npm run seed:demo                     # demo organizer + a tournament with 8 players
npm run dev                           # API on :3000, client on :5173; emails are printed here
```

You can create an account at http://localhost:5173/signup, then a tournament and its players from the
dashboard. For a quicker start, `seed:demo` creates an organizer with a tournament of 8 players, ready
to start; it prints the login to use. To start over, `npm run docker:reset` and migrate again.

### Behind a reverse proxy

Requests without a session (signing up, signing in, public pages) are rate-limited per client IP,
signed-in ones per user (`packages/server/src/middleware/rateLimits.ts`). By default the server trusts no proxy and uses the socket address,
so behind nginx, Caddy or a load balancer every player would share one limit. Set `TRUST_PROXY`
to the proxies allowed to set `X-Forwarded-For` — comma-separated IPs, CIDR ranges, or
`loopback` / `linklocal` / `uniquelocal` — and list every hop (e.g. CDN and load balancer). Hop
counts are not accepted: they let any client forge its IP. Every listed range is trusted as
written; a single range that covers everyone (`0.0.0.0/0`) is refused, but several broad ones can
still add up to everyone, so list only the proxies. In production the server logs a warning at
start-up when `TRUST_PROXY` is unset.

### Putting DuelTrack online

`render.yaml` describes everything DuelTrack needs on [Render](https://render.com): the server, which
also serves the web app (`CLIENT_DIST`), Postgres and Redis, all in Frankfurt.

1. In the Render dashboard: **New → Blueprint**, connect this GitHub repository and pick `main`.
   Render lists what it will create and what it costs; nothing is created before you confirm.
   It asks for `BREVO_API_KEY` (Brevo → SMTP & API → API keys) and `EMAIL_FROM` (a sender confirmed in
   Brevo): accounts need a confirmed email address, so the server does not start without them.
   In Brevo, also set the retention period of the transactional logs to 1 month: the privacy page
   (`packages/client/src/pages/PrivacyPage.tsx`) promises it, and Brevo keeps them forever by default.
2. Wait for the first deploy, then open the `onrender.com` address shown on the `dueltrack` service.

The secrets are generated by Render. Each push to `main` is deployed once CI is green: Render builds it,
runs the migrations, and switches over when `/health` answers.

**Backups:** the database can be restored to any moment of the last 3 days (7 on Render's Pro plan).
Restoring creates a **new** database next to the old one:

1. Dashboard, `dueltrack-db` → Recovery: restore, then check the data in the new database.
2. On the Blueprint's Settings page, turn **Auto Sync off**. Otherwise the next sync puts the service
   back on the old database, and results entered since then seem to vanish.
3. Set `DATABASE_URL` on the `dueltrack` service to the new database's internal URL.
4. Leave Auto Sync off until `render.yaml` names the new database.

After a restore, delete again what was deleted since that moment (the privacy page promises it is gone). A
manual export in Render is kept 7 days, longer than the 3 the privacy page names: don't make one with
players' data, or change the page.

**Personal data:** names of players without an account go 3 months after the event, by themselves. If someone
asks earlier and the organizer has deleted their own account, or a sign-up was never approved, blank
`guest_name` (to `Deleted player`) and `guest_email` in `tournament_players` and `tournament_registrations`.

**Public list of finished tournaments:** off for the private trial. For the public release set
`PUBLIC_TOURNAMENT_LIST=on` and update the privacy page; revisit the rate limits then too.

With a custom domain, set `CORS_ORIGIN` to it (`https://…`) on the `dueltrack` service.

## Testing

```bash
npm run build && npm test
```

- **Unit tests** (Vitest) for the pairing and standings engines, the offline sync queue, PDF output and validation.
- **Integration tests** drive the real Fastify app through `app.inject()` against a migrated Postgres test
  database (`dueltrack_test`, created automatically) and Redis, with no mocks. The player and result
  endpoints are checked for each role (organizer, judge, unrelated user, anonymous); the other routes are
  being backfilled to the same standard.
- **Domain rules are sourced independently.** The standings tests (tiebreakers, byes, draws) cite the Magic
  Tournament Rules section they encode rather than the PRD. Writing them that way found errors in the PRD
  itself, which are recorded in its changelog.
- **Mutation testing** was used to find assertions that passed regardless of the code under test.
- **Coverage floors** — `npm run test:coverage` measures every source file, tested or not, and fails if
  coverage drops below the floor set in each package's Vitest config. The floors only go up.
- **End-to-end tests** (Playwright, `npm run test:e2e`) drive the production client build and the real API
  in Chromium at a 375px-wide touch screen, against their own database (`dueltrack_e2e_test`, emptied at
  the start of each run). So far they cover creating an account and a tournament, adding players, and opening sign-ups through to approving a player; each new screen adds its own. First run:
  `npx playwright install --with-deps chromium` (`--with-deps` installs the system libraries Chromium needs on Linux).
- **CI** ([.github/workflows/ci.yml](.github/workflows/ci.yml)) builds and runs the full suite with coverage,
  including the integration tests against Postgres and Redis service containers, then the end-to-end
  tests, on every push.

## How this was built: AI agents with quality gates

DuelTrack was developed with Claude Code as a pair programmer, using
[Ruflo](https://www.npmjs.com/package/ruflo) for agent orchestration and memory and
[Agentic QE](https://www.npmjs.com/package/agentic-qe) for quality-engineering agents.
The agents write code; a definition of done in [CLAUDE.md](CLAUDE.md) decides when it is finished:

1. Each step starts as a user story with an acceptance test.
2. Tests are written first and seen failing.
3. Server behaviour is tested against real Postgres, including the permission cases.
4. Build and tests pass.
5. A separate reviewer agent reviews the change harshly; every major finding is fixed and re-reviewed before commit.

The agent also has to stop and ask, rather than guess, when the PRD contradicts itself or the
tournament rules, or when an expected test value would come only from the PRD.

This definition of done was introduced partway through the project, after the first features were built;
earlier code is being brought up to it, which is what the coverage floors track.

## Credits

The dev container setup is adapted from [cf-devpod](https://github.com/proffesor-for-testing/cf-devpod)
by Dragan Spiridonov, based on [agentists-quickstart](https://github.com/jedarden/agentists-quickstart).
