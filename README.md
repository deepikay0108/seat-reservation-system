# FairSeat — Limited-Capacity Event Ticket Booking System

A full-stack event booking engine built with **Node.js**, **Express**, **PostgreSQL (`pg`)**, and **React (Vite + Tailwind CSS)** engineered to guarantee zero overselling, automatic TTL hold expiration, idempotent booking confirmation, server-side ownership checks, and exact inventory reconciliation under concurrency.

---

## Core Guarantees (G1–G5)

| Guarantee | Implementation |
| --- | --- |
| **G1 — No Oversell** | `POST /api/holds` runs `UPDATE events SET available_seats = available_seats - $1 WHERE id = $2 AND available_seats >= $1 RETURNING *` inside a PostgreSQL transaction (`BEGIN ... COMMIT`). Availability is never decided via a JS `if` check before updating; `rowCount === 0` returns `409 Conflict`. Database `CHECK` constraints (`available_seats >= 0 AND available_seats <= total_capacity`) provide a second safety net. |
| **G2 — Self-Releasing Holds** | `releaseExpiredHolds(client)` locks lapsed `ACTIVE` holds (`expires_at <= NOW()`) with `FOR UPDATE SKIP LOCKED`, marks them `EXPIRED`, and atomically restores `seats_count` to `events.available_seats`. Runs both lazily before every read/hold/confirm/cancel operation and on a 10-second background `setInterval` sweeper. |
| **G3 — Idempotent Confirm** | `POST /api/holds/:id/confirm` requires an `Idempotency-Key` header (or `idempotency_key` body field). Checked before and after acquiring `SELECT ... FOR UPDATE` on the hold row, backed by a `UNIQUE (idempotency_key)` constraint in PostgreSQL. Retries (including concurrent retries) return `200 OK` with the original booking. |
| **G4 — Owner-Only Actions** | Confirming a hold and cancelling a hold or booking verify `record.user_id === req.user.id` server-side from the signed JWT (`403 Forbidden` on mismatch). |
| **G5 — Exact Book Reconciliation** | Every event query returns `available_seats`, `active_holds`, and `confirmed_bookings` in a single snapshot-consistent SQL query so `available_seats + active_holds + confirmed_bookings === total_capacity` holds at every instant. |

---

## Project Structure

```text
event-seat-booking-engine/
├── backend/
│   ├── src/
│   │   ├── config/db.js          # PostgreSQL Pool + auto-migration runner
│   │   ├── middleware/auth.js    # JWT authentication middleware
│   │   ├── routes/
│   │   │   ├── auth.js           # POST /api/auth/signup, /api/auth/login
│   │   │   ├── events.js         # GET/POST /api/events, GET /api/events/:id
│   │   │   ├── holds.js          # POST /api/holds, /:id/confirm, /:id/cancel
│   │   │   └── bookings.js       # GET /api/my-bookings, POST /api/bookings/:id/cancel
│   │   ├── services/holdExpiry.js# releaseExpiredHolds() + 10s sweeper
│   │   ├── schema.sql            # users, events, holds, bookings tables
│   │   └── server.js             # Express entry point
│   ├── tests/
│   │   └── concurrency.test.js   # G1-G5 concurrency, idempotency & auth suite
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── api/client.js         # Fetch client with JWT + persistent UUID idempotency keys
│   │   ├── components/
│   │   │   ├── CreateEventModal.jsx
│   │   │   ├── EventCard.jsx
│   │   │   └── HoldTimer.jsx
│   │   ├── pages/
│   │   │   ├── AuthPage.jsx
│   │   │   ├── EventsPage.jsx
│   │   │   └── MyBookingsPage.jsx
│   │   ├── App.jsx
│   │   └── main.jsx
│   ├── .env.example
│   └── package.json
├── PROMPTS.md
└── README.md
```

---

## Local Setup & Exact Run Commands

### Prerequisites
- **Node.js** 18+ (tested with Node 24)
- **PostgreSQL** 14+ (local instance or cloud PostgreSQL such as Neon / Render / Supabase)

### 1. Create the Database & Configure Environment

Create a PostgreSQL database (for example `fair_seat_booking`):

```sql
CREATE DATABASE fair_seat_booking;
```

Configure backend environment variables:

```bash
cd event-seat-booking-engine/backend
cp .env.example .env
```

Edit `backend/.env`:
```env
PORT=5000
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/fair_seat_booking
JWT_SECRET=replace-with-a-long-random-secret-key
CORS_ORIGIN=http://localhost:5173
HOLD_TTL_SECONDS=120
```

Configure frontend environment variables:

```bash
cd ../frontend
cp .env.example .env
```

`frontend/.env`:
```env
VITE_API_URL=http://localhost:5000
```

### 2. Install Dependencies

```bash
# Backend
cd event-seat-booking-engine/backend
npm install

# Frontend
cd ../frontend
npm install
```

### 3. Run the Backend (Auto-Migrates `schema.sql` on Startup)

```bash
cd event-seat-booking-engine/backend
npm start
```

The backend automatically executes `src/schema.sql` (`CREATE TABLE IF NOT EXISTS ...`) on startup and starts the 10-second hold expiry sweeper.

### 4. Run the Frontend

In a second terminal:

```bash
cd event-seat-booking-engine/frontend
npm run dev
```

Open `http://localhost:5173` in your browser.

### 5. Run the Concurrency & Guarantee Tests (G1–G5)

Make sure `backend/.env` points to a running PostgreSQL database, then run:

```bash
cd event-seat-booking-engine/backend
npm test
```

`tests/concurrency.test.js` executes:
- **G1:** Fires 20 concurrent `POST /api/holds` requests against a 5-seat event (`Promise.all`) and verifies exactly 5 return `201`, 15 return `409`, and `available_seats === 0`.
- **G2:** Forces hold expiration and verifies seats return to `available_seats`.
- **G3:** Fires 5 concurrent `POST /api/holds/:id/confirm` requests with the exact same `Idempotency-Key` and verifies only 1 booking row is created in PostgreSQL.
- **G4:** Verifies a second user receives `403 Forbidden` when trying to confirm or cancel another user's hold or booking.
- **G5:** Verifies `available_seats + active_holds + confirmed_bookings === total_capacity` after holds, expiries, and cancellations.

---

## Deploying to Production

1. **PostgreSQL:** Provision a managed PostgreSQL instance (Render PostgreSQL, Neon, or Supabase) and copy its connection string.
2. **Backend (Render Web Service):**
   - Root Directory: `event-seat-booking-engine/backend`
   - Build Command: `npm install`
   - Start Command: `npm start`
   - Environment Variables: `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN=<your-frontend-url>`, `DATABASE_SSL=true`
3. **Frontend (Vercel / Netlify / Render Static Site):**
   - Root Directory: `event-seat-booking-engine/frontend`
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - Environment Variables: `VITE_API_URL=<your-backend-url>`
