/**
 * Concurrency, Idempotency, Seat-Level Locking, Expiry, Ownership & Reconciliation Suite (G1-G5)
 *
 * Usage:
 *   1. Ensure PostgreSQL is running and backend/.env is configured.
 *   2. Run: npm test (from backend/)
 */
const assert = require('assert');
const crypto = require('crypto');
require('dotenv').config();

const { pool, runMigrations } = require('../src/config/db');
const { app } = require('../src/server');
const { releaseExpiredHolds } = require('../src/services/holdExpiry');

async function request(baseUrl, path, { method = 'GET', token = null, body = null, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }
  if (body !== null) {
    reqHeaders['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body: body !== null ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json };
}

async function runTests() {
  await runMigrations();

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const { port } = server.address();
  const baseUrl = process.env.TEST_API_URL || `http://127.0.0.1:${port}`;
  console.log(`Running G1-G5 tests against ${baseUrl}`);

  const suffix = crypto.randomUUID().slice(0, 8);
  const createdEventIds = [];
  const createdEmails = [
    `user-a-${suffix}@example.com`,
    `user-b-${suffix}@example.com`,
    `google-${suffix}@fairseat.app`,
  ];

  try {
    // 1. Sign up two distinct users + verify Google Demo Sign-In & Public Highlights
    const signupA = await request(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        name: `Test User A ${suffix}`,
        email: createdEmails[0],
        password: 'password123',
      },
    });
    assert.strictEqual(signupA.status, 201, `Expected 201 on User A signup, got ${signupA.status}`);
    const tokenA = signupA.body.token;

    const signupB = await request(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        name: `Test User B ${suffix}`,
        email: createdEmails[1],
        password: 'password123',
      },
    });
    assert.strictEqual(signupB.status, 201, `Expected 201 on User B signup, got ${signupB.status}`);
    const tokenB = signupB.body.token;

    const googleAuthRes = await request(baseUrl, '/api/auth/google', {
      method: 'POST',
      body: { demo: true, email: createdEmails[2], name: `Google User ${suffix}` },
    });
    assert.strictEqual(googleAuthRes.status, 200, 'Expected 200 on demo Google sign-in');
    assert.ok(googleAuthRes.body.token, 'Expected JWT from Google auth');

    const publicRes = await request(baseUrl, '/api/events/public');
    assert.strictEqual(publicRes.status, 200, 'Expected 200 on public landing highlights');

    // Edge cases: zero, negative capacity & negative price
    const badCapRes = await request(baseUrl, '/api/events', {
      method: 'POST',
      token: tokenA,
      body: {
        title: 'Bad Capacity Event',
        city: 'Hyderabad',
        category: 'Music',
        venue: 'Hitex',
        ticket_price: 500,
        event_date: new Date(Date.now() + 86400000).toISOString(),
        total_capacity: 0,
      },
    });
    assert.strictEqual(badCapRes.status, 400, 'Expected 400 for zero total_capacity');

    const badPriceRes = await request(baseUrl, '/api/events', {
      method: 'POST',
      token: tokenA,
      body: {
        title: 'Bad Price Event',
        city: 'Hyderabad',
        category: 'Music',
        venue: 'Hitex',
        ticket_price: -100,
        event_date: new Date(Date.now() + 86400000).toISOString(),
        total_capacity: 5,
      },
    });
    assert.strictEqual(badPriceRes.status, 400, 'Expected 400 for negative ticket_price');

    // Create Concert event (capacity = 5)
    const createEvent = await request(baseUrl, '/api/events', {
      method: 'POST',
      token: tokenA,
      body: {
        title: `Rush Concert ${suffix}`,
        description: 'Concurrency test event',
        city: 'Hyderabad',
        category: 'Music',
        layout_type: 'CONCERT',
        poster_key: 'distributed-systems',
        venue: 'Hitex Open Air Arena',
        ticket_price: 499,
        event_date: new Date(Date.now() + 86400000).toISOString(),
        total_capacity: 5,
      },
    });
    assert.strictEqual(createEvent.status, 201, `Expected 201 on event creation, got ${createEvent.status}`);
    const eventId = createEvent.body.event.id;
    createdEventIds.push(eventId);
    assert.strictEqual(createEvent.body.event.available_seats, 5);
    assert.strictEqual(createEvent.body.event.poster_key, 'distributed-systems');

    // Verify idempotent project event seeding (no duplicates on repeat call)
    const seed1 = await request(baseUrl, '/api/events/seed', { method: 'POST', token: tokenA });
    const seed2 = await request(baseUrl, '/api/events/seed', { method: 'POST', token: tokenA });
    assert.strictEqual(seed1.status, 201);
    assert.strictEqual(seed2.status, 201);
    assert.strictEqual(seed2.body.inserted_count, 0, 'Repeated seed must not create duplicate events');

    // Check seat map generated exact 5 seats
    const seatMapRes = await request(baseUrl, `/api/events/${eventId}/seats`, { token: tokenA });
    assert.strictEqual(seatMapRes.status, 200);
    assert.strictEqual(seatMapRes.body.seats.length, 5, 'Expected 5 seat rows in event_seats');
    assert.strictEqual(seatMapRes.body.seats[0].seat_code, 'A1');

    // Edge case: negative / non-integer seats_count
    const badHold = await request(baseUrl, '/api/holds', {
      method: 'POST',
      token: tokenA,
      body: { event_id: eventId, seats_count: -2 },
    });
    assert.strictEqual(badHold.status, 400, 'Expected 400 for negative seats_count');

    const floatHold = await request(baseUrl, '/api/holds', {
      method: 'POST',
      token: tokenA,
      body: { event_id: eventId, seats_count: 1.5 },
    });
    assert.strictEqual(floatHold.status, 400, 'Expected 400 for non-integer seats_count');

    // G1 (Seat-Level Contention): 5 concurrent requests racing for the exact same seat 'A1'
    console.log('Testing G1 (Seat-Level Lock): 5 concurrent requests racing for exact seat A1...');
    const seatRaceResults = await Promise.all([
      request(baseUrl, '/api/holds', {
        method: 'POST',
        token: tokenA,
        body: { event_id: eventId, seat_codes: ['A1'] },
      }),
      request(baseUrl, '/api/holds', {
        method: 'POST',
        token: tokenB,
        body: { event_id: eventId, seat_codes: ['A1'] },
      }),
      request(baseUrl, '/api/holds', {
        method: 'POST',
        token: tokenB,
        body: { event_id: eventId, seat_codes: ['A1'] },
      }),
      request(baseUrl, '/api/holds', {
        method: 'POST',
        token: tokenA,
        body: { event_id: eventId, seat_codes: ['A1'] },
      }),
      request(baseUrl, '/api/holds', {
        method: 'POST',
        token: tokenB,
        body: { event_id: eventId, seat_codes: ['A1'] },
      }),
    ]);
    const a1Wins = seatRaceResults.filter((r) => r.status === 201);
    const a1Conflicts = seatRaceResults.filter((r) => r.status === 409);
    assert.strictEqual(a1Wins.length, 1, `Expected exact 1 winner for seat A1, got ${a1Wins.length}`);
    assert.strictEqual(a1Conflicts.length, 4, `Expected 4 conflicts for seat A1, got ${a1Conflicts.length}`);
    // Release the A1 winner hold so we can test the remaining full-capacity rush cleanly
    await request(baseUrl, `/api/holds/${a1Wins[0].body.hold.id}/cancel`, {
      method: 'POST',
      token: a1Wins[0].body.hold.user_id === signupA.body.user.id ? tokenA : tokenB,
    });

    // G3 (Hold creation idempotency): 3 concurrent POST /api/holds with same Idempotency-Key -> 1 hold
    console.log('Testing G3 (Hold Idempotency): 3 concurrent hold requests with same Idempotency-Key...');
    const holdIdemKey = `hold-${crypto.randomUUID()}`;
    const idemHoldResults = await Promise.all(
      Array.from({ length: 3 }, () =>
        request(baseUrl, '/api/holds', {
          method: 'POST',
          token: tokenA,
          headers: { 'Idempotency-Key': holdIdemKey },
          body: { event_id: eventId, seat_codes: ['A1'] },
        })
      )
    );
    const holdIdsFromIdem = new Set(idemHoldResults.map((r) => r.body.hold.id));
    assert.strictEqual(holdIdsFromIdem.size, 1, 'Idempotent hold retries must return the same hold');

    const afterOneIdemHold = await request(baseUrl, `/api/events/${eventId}`, { token: tokenA });
    assert.strictEqual(
      afterOneIdemHold.body.event.available_seats,
      4,
      'Idempotent hold retries must deduct seats only once'
    );

    // G1: Fire 20 concurrent 1-seat hold requests against remaining 4 seats
    console.log('Testing G1: 20 concurrent hold requests for remaining 4 seats...');
    const holdRequests = Array.from({ length: 20 }, () =>
      request(baseUrl, '/api/holds', {
        method: 'POST',
        token: tokenA,
        body: { event_id: eventId, seats_count: 1 },
      })
    );
    const holdResults = await Promise.all(holdRequests);

    const successes = holdResults.filter((r) => r.status === 201);
    const conflicts = holdResults.filter((r) => r.status === 409);

    assert.strictEqual(successes.length, 4, `Expected exactly 4 holds to succeed, got ${successes.length}`);
    assert.strictEqual(conflicts.length, 16, `Expected exactly 16 holds to get 409, got ${conflicts.length}`);

    const afterRushEvent = await request(baseUrl, `/api/events/${eventId}`, { token: tokenA });
    assert.strictEqual(afterRushEvent.body.event.available_seats, 0, 'Expected available_seats === 0');
    assert.strictEqual(afterRushEvent.body.event.active_holds, 5, 'Expected active_holds === 5');
    assert.strictEqual(afterRushEvent.body.event.confirmed_bookings, 0, 'Expected confirmed_bookings === 0');
    assert.strictEqual(afterRushEvent.body.event.reconciled, true, 'Expected G5 reconciliation === true');
    console.log('G1 PASSED: Seat-level contention + 20 concurrent rush passed with 0 oversell.');

    // G4: Ownership enforcement on hold confirm & cancel
    console.log('Testing G4: Ownership checks (User B acting on User A hold)...');
    const targetHoldId = successes[0].body.hold.id;

    const hijackConfirm = await request(baseUrl, `/api/holds/${targetHoldId}/confirm`, {
      method: 'POST',
      token: tokenB,
      headers: { 'Idempotency-Key': `hijack-${crypto.randomUUID()}` },
    });
    assert.strictEqual(hijackConfirm.status, 403, `Expected 403 when User B confirms User A hold, got ${hijackConfirm.status}`);

    const hijackCancel = await request(baseUrl, `/api/holds/${targetHoldId}/cancel`, {
      method: 'POST',
      token: tokenB,
    });
    assert.strictEqual(hijackCancel.status, 403, `Expected 403 when User B cancels User A hold, got ${hijackCancel.status}`);
    console.log('G4 PASSED: Non-owner confirm and cancel refused with 403 Forbidden.');

    // G3: Concurrent idempotent confirm with simulated payment metadata
    console.log('Testing G3: 5 concurrent confirm requests with identical idempotency key...');
    const idempotencyKey = `confirm-${crypto.randomUUID()}`;
    const confirmRequests = Array.from({ length: 5 }, () =>
      request(baseUrl, `/api/holds/${targetHoldId}/confirm`, {
        method: 'POST',
        token: tokenA,
        headers: { 'Idempotency-Key': idempotencyKey },
        body: { payment_method: 'Card' },
      })
    );
    const confirmResults = await Promise.all(confirmRequests);

    const createdBookings = confirmResults.filter((r) => r.status === 201);
    const replayedBookings = confirmResults.filter((r) => r.status === 200);
    assert.strictEqual(createdBookings.length, 1, `Expected 1 response with 201, got ${createdBookings.length}`);
    assert.strictEqual(replayedBookings.length, 4, `Expected 4 responses with 200 replay, got ${replayedBookings.length}`);

    const bookingIds = new Set(confirmResults.map((r) => r.body.booking.id));
    assert.strictEqual(bookingIds.size, 1, 'Expected all 5 confirm responses to reference the exact same booking ID');
    assert.strictEqual(createdBookings[0].body.booking.payment_method, 'Card');
    assert.strictEqual(createdBookings[0].body.booking.payment_status, 'PAID');
    assert.strictEqual(createdBookings[0].body.booking.total_amount, 499);
    assert.ok(createdBookings[0].body.booking.booking_ref, 'Expected generated booking_ref');

    const dbBookingCount = await pool.query('SELECT COUNT(*)::INT AS cnt FROM bookings WHERE hold_id = $1', [
      targetHoldId,
    ]);
    assert.strictEqual(dbBookingCount.rows[0].cnt, 1, 'Expected exactly 1 booking row in PostgreSQL');
    console.log('G3 PASSED: 5 concurrent confirms produced exactly 1 booking and payment receipt.');

    // G4 on booking cancel
    const confirmedBookingId = createdBookings[0].body.booking.id;
    const hijackBookingCancel = await request(baseUrl, `/api/bookings/${confirmedBookingId}/cancel`, {
      method: 'POST',
      token: tokenB,
    });
    assert.strictEqual(hijackBookingCancel.status, 403, 'Expected 403 when User B cancels User A booking');

    // G2: Hold expiry releases seats & resets event_seats back to AVAILABLE
    console.log('Testing G2: Hold expiration releases seats back to inventory and seat map...');
    const expiringHoldId = successes[1].body.hold.id;
    const expiringSeatCode = successes[1].body.hold.seat_codes[0];
    await pool.query(`UPDATE holds SET expires_at = NOW() - INTERVAL '5 seconds' WHERE id = $1`, [
      expiringHoldId,
    ]);
    await releaseExpiredHolds();

    const afterExpiryEvent = await request(baseUrl, `/api/events/${eventId}`, { token: tokenA });
    assert.strictEqual(afterExpiryEvent.body.event.available_seats, 1, 'Expected 1 seat returned after expiry');
    assert.strictEqual(afterExpiryEvent.body.event.active_holds, 3, 'Expected 3 active holds remaining');
    assert.strictEqual(afterExpiryEvent.body.event.confirmed_bookings, 1, 'Expected 1 confirmed booking');
    assert.strictEqual(afterExpiryEvent.body.event.reconciled, true, 'Expected G5 reconciliation after expiry');

    const seatMapAfterExpiry = await request(baseUrl, `/api/events/${eventId}/seats`, { token: tokenA });
    const releasedSeat = seatMapAfterExpiry.body.seats.find((s) => s.seat_code === expiringSeatCode);
    assert.strictEqual(releasedSeat.status, 'AVAILABLE', 'Expired hold seat must return to AVAILABLE on seat map');
    console.log('G2 PASSED: Expired hold released seat back to available_seats and seat map.');

    // G5 & G3 (Idempotent Cancel): Cancel active hold & confirmed booking, verify seat-map alignment
    console.log('Testing G5: Idempotent cancellations & seat-map reconciliation endpoint...');
    const cancelHoldId = successes[2].body.hold.id;
    const cancelHoldKey = `cancel-hold-${crypto.randomUUID()}`;
    const cancelHold1 = await request(baseUrl, `/api/holds/${cancelHoldId}/cancel`, {
      method: 'POST',
      token: tokenA,
      headers: { 'Idempotency-Key': cancelHoldKey },
    });
    const cancelHold2 = await request(baseUrl, `/api/holds/${cancelHoldId}/cancel`, {
      method: 'POST',
      token: tokenA,
      headers: { 'Idempotency-Key': cancelHoldKey },
    });
    assert.strictEqual(cancelHold1.status, 200);
    assert.strictEqual(cancelHold2.status, 200);
    assert.strictEqual(cancelHold2.body.idempotent_replay, true);

    const cancelBookingKey = `cancel-booking-${crypto.randomUUID()}`;
    const cancelBooking1 = await request(baseUrl, `/api/bookings/${confirmedBookingId}/cancel`, {
      method: 'POST',
      token: tokenA,
      headers: { 'Idempotency-Key': cancelBookingKey },
    });
    const cancelBooking2 = await request(baseUrl, `/api/bookings/${confirmedBookingId}/cancel`, {
      method: 'POST',
      token: tokenA,
      headers: { 'Idempotency-Key': cancelBookingKey },
    });
    assert.strictEqual(cancelBooking1.status, 200);
    assert.strictEqual(cancelBooking2.status, 200);
    assert.strictEqual(cancelBooking2.body.idempotent_replay, true);

    const reconRes = await request(baseUrl, `/api/events/${eventId}/reconciliation`, {
      token: tokenA,
    });
    assert.strictEqual(reconRes.status, 200);
    assert.strictEqual(reconRes.body.available_seats, 3, 'Expected 3 available seats');
    assert.strictEqual(reconRes.body.active_holds, 2, 'Expected 2 active holds');
    assert.strictEqual(reconRes.body.confirmed_bookings, 0, 'Expected 0 confirmed bookings');
    assert.strictEqual(reconRes.body.drift, 0, 'Expected zero seat drift');
    assert.strictEqual(reconRes.body.seat_map_aligned, true, 'Expected seat_map_aligned === true');
    assert.strictEqual(reconRes.body.reconciled, true, 'Expected G5 reconciliation === true');

    const systemRecon = await request(baseUrl, '/api/events/reconciliation', { token: tokenA });
    assert.strictEqual(systemRecon.status, 200);
    assert.strictEqual(systemRecon.body.all_reconciled, true, 'Expected system-wide reconciliation === true');
    assert.strictEqual(systemRecon.body.total_drift, 0, 'Expected zero system-wide drift');
    console.log('G5 PASSED: available_seats (3) + active_holds (2) + confirmed_bookings (0) === total_capacity (5), seat map aligned, drift === 0.');

    console.log('\nALL G1-G5 TESTS PASSED!');
  } finally {
    if (createdEventIds.length > 0) {
      await pool.query('DELETE FROM events WHERE id = ANY($1::int[])', [createdEventIds]).catch(() => {});
    }
    await pool
      .query('DELETE FROM users WHERE email = ANY($1::text[])', [createdEmails])
      .catch(() => {});

    server.close();
    await pool.end();
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
