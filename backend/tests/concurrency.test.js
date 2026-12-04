/**
 * Concurrency, Idempotency, Expiry, Ownership & Reconciliation Test Suite (G1-G5)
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
  let createdEventId = null;

  try {
    // 1. Sign up two distinct users
    const signupA = await request(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        name: `Test User A ${suffix}`,
        email: `user-a-${suffix}@example.com`,
        password: 'password123',
      },
    });
    assert.strictEqual(signupA.status, 201, `Expected 201 on User A signup, got ${signupA.status}`);
    const tokenA = signupA.body.token;

    const signupB = await request(baseUrl, '/api/auth/signup', {
      method: 'POST',
      body: {
        name: `Test User B ${suffix}`,
        email: `user-b-${suffix}@example.com`,
        password: 'password123',
      },
    });
    assert.strictEqual(signupB.status, 201, `Expected 201 on User B signup, got ${signupB.status}`);
    const tokenB = signupB.body.token;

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

    // Create event with total_capacity = 5, venue, and ticket_price = 499
    const createEvent = await request(baseUrl, '/api/events', {
      method: 'POST',
      token: tokenA,
      body: {
        title: `Rush Concert ${suffix}`,
        description: 'Concurrency test event',
        city: 'Hyderabad',
        category: 'Music',
        venue: 'Hitex Open Air Arena',
        ticket_price: 499,
        event_date: new Date(Date.now() + 86400000).toISOString(),
        total_capacity: 5,
      },
    });
    assert.strictEqual(createEvent.status, 201, `Expected 201 on event creation, got ${createEvent.status}`);
    createdEventId = createEvent.body.event.id;
    assert.strictEqual(createEvent.body.event.available_seats, 5);
    assert.strictEqual(createEvent.body.event.venue, 'Hitex Open Air Arena');
    assert.strictEqual(createEvent.body.event.ticket_price, 499);

    // Edge case: negative / non-integer seats_count
    const badHold = await request(baseUrl, '/api/holds', {
      method: 'POST',
      token: tokenA,
      body: { event_id: createdEventId, seats_count: -2 },
    });
    assert.strictEqual(badHold.status, 400, 'Expected 400 for negative seats_count');

    const floatHold = await request(baseUrl, '/api/holds', {
      method: 'POST',
      token: tokenA,
      body: { event_id: createdEventId, seats_count: 1.5 },
    });
    assert.strictEqual(floatHold.status, 400, 'Expected 400 for non-integer seats_count');

    // G3 (Hold creation idempotency): 3 concurrent POST /api/holds with same Idempotency-Key -> 1 hold
    console.log('Testing G3 (Hold Idempotency): 3 concurrent hold requests with same Idempotency-Key...');
    const holdIdemKey = `hold-${crypto.randomUUID()}`;
    const idemHoldResults = await Promise.all(
      Array.from({ length: 3 }, () =>
        request(baseUrl, '/api/holds', {
          method: 'POST',
          token: tokenA,
          headers: { 'Idempotency-Key': holdIdemKey },
          body: { event_id: createdEventId, seats_count: 1 },
        })
      )
    );
    const holdIdsFromIdem = new Set(idemHoldResults.map((r) => r.body.hold.id));
    assert.strictEqual(holdIdsFromIdem.size, 1, 'Idempotent hold retries must return the same hold');

    const afterOneIdemHold = await request(baseUrl, `/api/events/${createdEventId}`, { token: tokenA });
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
        body: { event_id: createdEventId, seats_count: 1 },
      })
    );
    const holdResults = await Promise.all(holdRequests);

    const successes = holdResults.filter((r) => r.status === 201);
    const conflicts = holdResults.filter((r) => r.status === 409);

    assert.strictEqual(successes.length, 4, `Expected exactly 4 holds to succeed, got ${successes.length}`);
    assert.strictEqual(conflicts.length, 16, `Expected exactly 16 holds to get 409, got ${conflicts.length}`);

    const afterRushEvent = await request(baseUrl, `/api/events/${createdEventId}`, { token: tokenA });
    assert.strictEqual(afterRushEvent.body.event.available_seats, 0, 'Expected available_seats === 0');
    assert.strictEqual(afterRushEvent.body.event.active_holds, 5, 'Expected active_holds === 5');
    assert.strictEqual(afterRushEvent.body.event.confirmed_bookings, 0, 'Expected confirmed_bookings === 0');
    assert.strictEqual(afterRushEvent.body.event.reconciled, true, 'Expected G5 reconciliation === true');
    console.log('G1 PASSED: 4 succeeded, 16 got 409, total active_holds === 5, available_seats === 0.');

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

    // G3: Concurrent idempotent confirm with simulated payment metadata (5 concurrent requests, same key)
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

    // G2: Hold expiry releases seats
    console.log('Testing G2: Hold expiration releases seats back to inventory...');
    const expiringHoldId = successes[1].body.hold.id;
    await pool.query(`UPDATE holds SET expires_at = NOW() - INTERVAL '5 seconds' WHERE id = $1`, [
      expiringHoldId,
    ]);
    await releaseExpiredHolds();

    const afterExpiryEvent = await request(baseUrl, `/api/events/${createdEventId}`, { token: tokenA });
    assert.strictEqual(afterExpiryEvent.body.event.available_seats, 1, 'Expected 1 seat returned after expiry');
    assert.strictEqual(afterExpiryEvent.body.event.active_holds, 3, 'Expected 3 active holds remaining');
    assert.strictEqual(afterExpiryEvent.body.event.confirmed_bookings, 1, 'Expected 1 confirmed booking');
    assert.strictEqual(afterExpiryEvent.body.event.reconciled, true, 'Expected G5 reconciliation after expiry');
    console.log('G2 PASSED: Expired hold released 1 seat back to available_seats.');

    // G5 & G3 (Idempotent Cancel): Cancel active hold twice with same key, cancel booking twice with same key
    console.log('Testing G5: Idempotent cancellations & reconciliation endpoint...');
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
    assert.strictEqual(cancelHold1.status, 200, 'Expected 200 cancelling active hold');
    assert.strictEqual(cancelHold2.status, 200, 'Expected 200 on idempotent hold cancel retry');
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
    assert.strictEqual(cancelBooking1.status, 200, 'Expected 200 cancelling confirmed booking');
    assert.strictEqual(cancelBooking2.status, 200, 'Expected 200 on idempotent booking cancel retry');
    assert.strictEqual(cancelBooking2.body.idempotent_replay, true);

    const reconRes = await request(baseUrl, `/api/events/${createdEventId}/reconciliation`, {
      token: tokenA,
    });
    assert.strictEqual(reconRes.status, 200);
    assert.strictEqual(reconRes.body.available_seats, 3, 'Expected 3 available seats');
    assert.strictEqual(reconRes.body.active_holds, 2, 'Expected 2 active holds');
    assert.strictEqual(reconRes.body.confirmed_bookings, 0, 'Expected 0 confirmed bookings');
    assert.strictEqual(reconRes.body.drift, 0, 'Expected zero seat drift');
    assert.strictEqual(reconRes.body.reconciled, true, 'Expected G5 reconciliation === true');

    const systemRecon = await request(baseUrl, '/api/events/reconciliation', { token: tokenA });
    assert.strictEqual(systemRecon.status, 200);
    assert.strictEqual(systemRecon.body.all_reconciled, true, 'Expected system-wide reconciliation === true');
    assert.strictEqual(systemRecon.body.total_drift, 0, 'Expected zero system-wide drift');
    console.log('G5 PASSED: available_seats (3) + active_holds (2) + confirmed_bookings (0) === total_capacity (5), drift === 0.');

    console.log('\nALL G1-G5 TESTS PASSED!');
  } finally {
    if (createdEventId) {
      await pool.query('DELETE FROM events WHERE id = $1', [createdEventId]).catch(() => {});
    }
    await pool
      .query('DELETE FROM users WHERE email IN ($1, $2)', [
        `user-a-${suffix}@example.com`,
        `user-b-${suffix}@example.com`,
      ])
      .catch(() => {});

    server.close();
    await pool.end();
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
