# AGENTS.md

## Setup & verification order
- Node 22 + npm + PostgreSQL 16; copy `.env.example` to `.env`. `src/config/env.ts` validates env with Zod on import and exits if `DATABASE_URL`, 32+ char `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET`, or `GROQ_API_KEY` is missing (even in tests).
- `docker compose up -d postgres` creates only `live_meeting`; create `live_meeting_test` separately and apply migrations to it with `npx prisma migrate deploy`.
- CI order (`.github/workflows/ci.yml`): `npm ci` → `npx prisma generate` → `npx prisma migrate deploy` → `npm run typecheck` → `npm run test:unit` → `npm run test:integration`. `prisma generate` is required before typecheck/build.
- Hooks: `.husky/pre-commit` = `typecheck` + `test:unit`; `.husky/pre-push` = `test:integration`. No ESLint/Prettier config exists.
- `npm test` includes `tests/concurrency/`; `test:unit` and `test:integration` do not.

## Tests & destructive DB setup
- `tests/setup.ts` (loaded for every suite, including unit tests) swaps `DATABASE_URL` → `TEST_DATABASE_URL` only when `NODE_ENV=test`, and wipes all tables in `beforeAll`. Never run bare `npm test` against a dev `.env`; use `NODE_ENV=test`.
- Single suite: `NODE_ENV=test npx vitest run tests/integration/auth.test.ts` or `npx vitest run tests/unit/textrank.test.ts`.
- `vitest.config.ts` forces serial execution (`fileParallelism: false`, `maxWorkers: 1`) because suites share one DB; don't parallelize.
- OTPs are hashed in DB, so integration tests bypass email by inserting a known `hashOtp(code)` row; in dev, `src/utils/mailer.ts` logs the OTP instead of sending SMTP.

## Architecture & toolchain quirks
- TypeScript ESM (`"type": "module"`, `NodeNext`): relative imports use `.js` extensions. `tsconfig.json` checks `src/**/*.ts` only (strict + `noUnusedLocals`/`noUnusedParameters`/`noUncheckedIndexedAccess`); `tests/` are excluded.
- `src/index.ts` verifies DB connectivity, starts Express from `createApp()` (`src/app.ts`: `/health`, `/auth`, `/meetings`, `/search`, `/export`), and attaches `ws` at `/ws` (`src/ws/stream.ts`).
- Prisma 7 uses `@prisma/adapter-pg` (`src/config/prisma.ts`) with `prisma.config.ts` loading `.env`. Migrations create DB-only objects absent from `schema.prisma`: generated `segments.search_vector` FTS column + GIN index (used by raw SQL in `searchController.ts`) and CHECK constraints — don't use `prisma db push` to recreate the schema.
- `NODE_ENV=test` selects `MockTranslator` and `PassthroughTranscriber`. Otherwise Groq Whisper is used when `GROQ_API_KEY` is set and not `test-key` (else passthrough), and `LocalTranslator` calls `TRANSLATOR_URL/translate` with a 5s timeout; translation errors are swallowed and stored as `null`.
- `/ws?token=<JWT>&meetingId=<id>` accepts text frames (`partial`, `final`, `ping`) and binary audio (Groq mode). Finalized segments are idempotent on `UNIQUE(meeting_id, seq)` + in-memory `session.lastSeq`, then emit `final` and `action` frames (`src/ws/sessionManager.ts`).
- Auth: access JWT carries `{sub, tv}`, checked against `user.status === 'active'` and `tokenVersion`; refresh tokens are SHA-256-hashed, rotated, and revoke their whole family on reuse (`src/services/tokenService.ts`).
- `POST /meetings/:id/finalize` only transitions `recording → finalizing`; `generateSummaryForMeeting` in `src/services/summaryService.ts` exists but is not wired to any route or WS handler yet.
- Export `/export/:id?format=markdown|json|srt` returns 409 while the meeting is `recording`.
- Root `Dockerfile` runs `npx prisma migrate deploy && node dist/index.js`; compose waits for healthy postgres + translator. `translator/` currently contains only its `Dockerfile`/`.dockerignore`, though `.github/workflows/ci.yml` and `docker-compose.yml` build the translator image from that context.
