# Build plan exemplar

A realistic example for the neighborhood gym class booking app on the `web-app` starter. Match this structure, tone, and level of detail using the current project's PRD and starter.

```markdown
## In short

- Runs on **one small server with a React client and validated JSON stores** (about **$6/month**), inside your $20 budget.
- You supply **SMTP credentials** for booking confirmations; you can **click through every screen early on sample data**.
- Biggest risk is **unusual rows in the schedule spreadsheet**. The fallback skips bad rows, lists each error, and lets staff add classes by hand.

## Architecture and stack

- **Starter and client**: `web-app` starter `client/` (Vite, React 19, React Router, TanStack Query, Tailwind CSS v4, `@corbits/react-ui`).
- **Server and validation**: `server/` runs Hono on Bun with `zod` and `@hono/zod-validator`; shared wire schemas live in `packages/shared/src/index.ts`.
- **Storage**: Starter `createStore` (`server/src/store.ts`) keeps validated JSON files under `server/data/`. Serialized atomic `update()` calls enforce class capacity (`US-2`) with zero extra database fees.
- **Hosting**: Single $6/month Linux server keeping `server/data/` across releases; handles 50 concurrent users.
- **Outside service**: Confirmation emails send via `nodemailer` using the gym's SMTP credentials from environment variables.
- **Extra packages**: `xlsx@0.18.5` in `server/` (parses `.xlsx` uploads for `US-5`), `nodemailer@6.9.16` in `server/` (sends confirmation emails for `AC-1`).

## Data model and interfaces

Shared `zod` schemas in `packages/shared/src/index.ts` and `createStore` files under `server/data/`:

- `users`: `id`, `email` (unique), `passwordHash`, `name`, `role` (`member` | `staff`), `createdAt`.
- `classes`: `id`, `title`, `instructor`, `startsAt`, `durationMin`, `capacity`, `cancelledAt`.
- `bookings`: `id`, `classId`, `userId`, `status` (`booked` | `attended` | `no_show` | `cancelled`), `createdAt`.

Hono API routes under `/api` in `server/src/routes/`:

- `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` (HTTP-only session cookie).
- `GET /api/classes?week=YYYY-MM-DD`, `POST /api/classes`, `PATCH /api/classes/:id`, `POST /api/classes/import`.
- `GET /api/bookings/mine`, `POST /api/bookings`, `DELETE /api/bookings/:id`.
- `GET /api/rosters/:classId`, `PATCH /api/rosters/:classId/bookings/:bookingId`.

Client routes in `client/src/routes.tsx`: `/timetable`, `/my-bookings`, `/staff/roster/:classId`, `/staff/timetable`, `/login`.

## Build order

1. **Shared schemas and sample screens**: `packages/shared/src/index.ts`, `client/src/sample-data.ts`, layout shell, and all four screens using `QueryState`. Exit: `bun run typecheck` passes and visual checks confirm every screen renders cleanly on sample data.
2. **Stores, auth, and booking rules**: `server/src/stores.ts`, `server/src/demo-account.ts` (`seedDemoAccount`), `server/src/routes/auth.ts`, `classes.ts`, `bookings.ts` (`US-1`, `US-2`, `US-3`). Exit: `bun test` passes booking, capacity rejection, and two-hour cutoff tests.
3. **Wire member flows**: Connect `client/src/api.ts`, `/timetable`, and `/my-bookings` to `/api`. Exit: demo member signs in, books a class, sees it in My bookings, and sees "Full" at capacity.
4. **Staff rosters and schedule import**: `server/src/routes/rosters.ts`, `import.ts`, wire `/staff/roster/:classId` and `/staff/timetable`, delete `sample-data.ts` (`US-4`, `US-5`). Exit: staff import `.xlsx`, see skipped-row errors, and mark attendance with reload persistence.
5. **Confirmation emails and final checks**: Wire `server/src/email.ts`, verify WCAG 2.1 AA contrast and keyboard flow, run full checks. Exit: booking sends one email; `bun run typecheck`, `bun run build`, `bun test`, and visual checks pass.

## Verification plan

Run `bun run typecheck`, `bun run build`, and `bun test` after each slice. Inspect each screen visually at desktop (`1280x800`) and phone (`390x844`) widths in light and dark mode. High-signal API tests live in `server/src/routes/bookings.test.ts` and `server/src/routes/import.test.ts`.

- [ ] **AC-1**: `bookings.test.ts` books an open class and confirms spots drop by one. It checks `/api/bookings/mine` and one email dispatch.
- [ ] **AC-2**: `bookings.test.ts` sends two concurrent requests for the last spot. One succeeds, and the second gets `409 Conflict`.
- [ ] **AC-3**: `bookings.test.ts` calls `DELETE /api/bookings/:id` 90 minutes before start and confirms `400`. Visual check on `/my-bookings` confirms disabled Cancel and cutoff notice.
- [ ] **AC-4**: `bookings.test.ts` marks attendance via `PATCH /api/rosters/:classId/bookings/:bookingId`. Reloading `/staff/roster/:classId` confirms persistence.
- [ ] **AC-5**: `import.test.ts` uploads a fixture `.xlsx` with one invalid row. Valid rows save, and the invalid row returns its row number and reason.

## Estimate

- **Agent time**: 35 to 55 minutes sequential (`Slice 1: 8-12m + Slice 2: 8-12m + Slice 3: 6-10m + Slice 4: 8-12m + Slice 5: 5-9m`).
- **Token cost**: Using active model rates (`$3.00/M` input, `$15.00/M` output) at `8.5k–11k` input tokens/min and `1.1k–1.8k` output tokens/min. Low (`35m × 8.5k ≈ 300k` input, `35m × 1.15k ≈ 40k` output): `0.30M × $3.00 + 0.04M × $15.00 = $1.50`. High (`55m × 10.9k ≈ 600k` input, `55m × 1.82k ≈ 100k` output): `0.60M × $3.00 + 0.10M × $15.00 = $3.30`. Range: `$1.50 to $3.30` (or token counts alone on a subscription). Main driver: spreadsheet import edge cases.

## Risks and fallbacks

- **Two members book the last spot together**: Check capacity and insert inside one serialized `createStore.update()` call. The second request gets `409 Conflict` and refreshes.
- **Malformed rows in the gym's `.xlsx` file**: Validate each row with shared `zod` schemas and import valid rows. Return skipped rows so staff add edge cases by hand.
- **SMTP outage during booking**: Save the booking first and log the send error without losing the spot. Show a retry notice to staff.
```
