# AI Prompts & Engineering Log (`PROMPTS.md`)

> Record each prompt, what the AI generated, what was wrong or fragile, and what you changed — with links to the corresponding Git commits as you push your work.

---

### Entry 1 — 2026-12-04 — Atomic Seat Hold & Preventing Oversell (G1)
- **What I asked for:** Implement `POST /api/holds` to reserve `1..N` seats for an event without ever overselling under concurrent traffic.
- **What the AI produced:** Initial draft ran `SELECT available_seats FROM events WHERE id = $1`, checked `if (event.available_seats < seats_count) return 409`, and then ran `UPDATE events SET available_seats = available_seats - $1`.
- **What was wrong with it:** Classic Time-of-Check to Time-of-Use (TOCTOU) race condition. Under `READ COMMITTED`, two concurrent requests for the last seat both read `available_seats = 1`, both pass the JS `if` check, and both decrement — overselling capacity (or hitting a `CHECK (available_seats >= 0)` crash instead of a clean `409`).
- **What I did instead:** Removed the JS availability check completely and enforced availability inside PostgreSQL using an atomic conditional update:
  `UPDATE events SET available_seats = available_seats - $1 WHERE id = $2 AND available_seats >= $1 RETURNING *`
  inside `BEGIN ... COMMIT`. Only if `rowCount === 0` do we check if the event exists (`404`) or is out of seats (`409`).
- **Commit:** [`7d015e1`](https://github.com/deepikay0108/seat-reservation-system/commit/7d015e1)

---

### Entry 2 — 2026-12-04 — Concurrent Confirm Race with Identical Idempotency Key (G3)
- **What I asked for:** Implement `POST /api/holds/:id/confirm` so retrying the same `Idempotency-Key` returns the original booking instead of creating a duplicate or failing.
- **What the AI produced:** Checked `SELECT * FROM bookings WHERE idempotency_key = $1` at the top of the transaction, then acquired `SELECT * FROM holds WHERE id = $1 FOR UPDATE`, then rejected any hold where `hold.status !== 'ACTIVE'` with `400 Bad Request`.
- **What was wrong with it:** When 5 identical confirm requests arrive concurrently before any commits, all 5 pass the initial `bookings` lookup with 0 rows. Request 1 locks the hold, marks it `CONFIRMED`, inserts the booking, and commits. Requests 2–5 wake up from `FOR UPDATE`, see `hold.status === 'CONFIRMED'`, and wrongly fail with `400 Bad Request` instead of returning `200 OK` with the created booking.
- **What I did instead:** Added a second `SELECT * FROM bookings WHERE idempotency_key = $1` lookup *after* acquiring `SELECT ... FOR UPDATE` on the hold row (plus a `23505` unique-constraint fallback handler) so concurrent identical retries cleanly return `200 OK` with `{ booking, idempotent_replay: true }`.
- **Commit:** [`7d015e1`](https://github.com/deepikay0108/seat-reservation-system/commit/7d015e1)

---

### Entry 3 — 2026-12-04 — Lock Ordering & Double-Release Protection in Hold Expiry (G2 & G5)
- **What I asked for:** Create `releaseExpiredHolds(client)` to transition lapsed `ACTIVE` holds to `EXPIRED` and restore seats to `events.available_seats` both on-demand and via a 10s interval sweeper.
- **What the AI produced:** Queried expired holds with `SELECT ...` in JS, looped through each hold in JavaScript, and fired separate `UPDATE holds` and `UPDATE events` statements without locking or transaction boundaries when called from the interval sweeper.
- **What was wrong with it:** Two overlapping sweepers or a sweeper racing with `POST /api/holds` could pick up the same expired hold row and add `seats_count` back to `events.available_seats` twice, breaking G5 reconciliation (`available + active_holds + confirmed_bookings = total_capacity`).
- **What I did instead:** Replaced the JS loop with a single atomic PostgreSQL CTE using `ORDER BY id FOR UPDATE SKIP LOCKED`, updating `holds` to `'EXPIRED'`, aggregating seats per `event_id`, and updating `events.available_seats` in one transaction (`BEGIN ... COMMIT` when called standalone, or participating in the caller's transaction when `externalClient` is passed).
- **Commit:** [`7d015e1`](https://github.com/deepikay0108/seat-reservation-system/commit/7d015e1)

---

### Entry 4 — 2026-12-04 — Server-Side Ownership & Expired Hold Cancellation Races (G4 & G5)
- **What I asked for:** Enforce that users can only confirm or cancel their own holds and bookings (`403 Forbidden`), and cancelling restores seats accurately.
- **What the AI produced:** `POST /api/holds/:id/cancel` checked `hold.user_id !== req.user.id` without calling `releaseExpiredHolds(client)` first and without `FOR UPDATE`.
- **What was wrong with it:** Without `FOR UPDATE`, two simultaneous `POST /api/holds/:id/cancel` requests could both see `status === 'ACTIVE'` and both increment `available_seats`, creating phantom seats above `total_capacity`. Also, cancelling a hold whose TTL had already elapsed should fail cleanly as expired rather than marking it `CANCELLED`.
- **What I did instead:** Locked the target row with `SELECT ... FOR UPDATE` inside a transaction, ran `releaseExpiredHolds(client)` first for holds, checked `record.user_id !== req.user.id` server-side (`403`), and verified `status === 'ACTIVE'` (for holds) or `'CONFIRMED'` (for bookings) before updating state and restoring `seats_count`.
- **Commit:** [`7d015e1`](https://github.com/deepikay0108/seat-reservation-system/commit/7d015e1)

---

### Entry 5 — 2026-12-04 — Input Validation, 32-Bit Integer Overflow & Malformed JSON Edge Cases
- **What I asked for:** Harden `POST /api/events` and `POST /api/holds` against malformed payloads, floats, zero/negative numbers, and oversized integers.
- **What the AI produced:** Used `parseInt(req.body.seats_count, 10)` and `if (!seats || seats <= 0)`.
- **What was wrong with it:** `parseInt("1.5", 10)` silently truncates to `1` instead of rejecting non-integers with `400`, and large numbers like `999999999999` pass JS validation and trigger an unhandled `500` PostgreSQL `integer out of range` error. Also malformed JSON in `express.json()` returned an HTML stack trace.
- **What I did instead:** Built a strict `parsePositiveInt` validator rejecting floats, non-numeric strings, `<= 0`, and values above `2147483647` (32-bit `INT` max) with `400 Bad Request`, and added an Express JSON `SyntaxError` middleware returning clean `400` JSON.
- **Commit:** [`7d015e1`](https://github.com/deepikay0108/seat-reservation-system/commit/7d015e1)


---

### Entry 6 — 2026-12-04 — Auto-Migration `schema.sql` Relative Path Bug
- **What I asked for:** Run `schema.sql` automatically when the Express server boots via `runMigrations()` in `backend/src/config/db.js`.
- **What the AI produced:** Used `path.join(__dirname, 'schema.sql')` inside `backend/src/config/db.js`.
- **What was wrong with it:** Running `npm start` threw `ENOENT: no such file or directory, open '.../backend/src/config/schema.sql'` because `db.js` lives inside `src/config/` while `schema.sql` lives one level up in `src/schema.sql`.
- **What I did instead:** Updated `runMigrations()` in `backend/src/config/db.js` to `path.join(__dirname, '..', 'schema.sql')` and verified the resolved path exists before server startup.
- **Commit:** [`f026c06`](https://github.com/deepikay0108/seat-reservation-system/commit/f026c06)
