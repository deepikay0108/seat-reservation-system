const crypto = require('crypto');
const express = require('express');
const { pool } = require('../config/db');
const { authenticate } = require('../middleware/auth');
const { releaseExpiredHolds } = require('../services/holdExpiry');
const { ensureEventSeats } = require('../services/seatLayout');
const {
  extractIdempotencyKey,
  lockAndFindIdempotentResponse,
  saveIdempotentResponse,
} = require('../services/idempotency');

const router = express.Router();

const PAYMENT_METHODS = new Set(['UPI', 'CARD', 'NETBANKING']);

function parsePositiveInt(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0 && value <= 2147483647 ? value : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const num = Number(value.trim());
    return Number.isSafeInteger(num) && num > 0 && num <= 2147483647 ? num : null;
  }
  return null;
}

function parseSeatCodes(raw) {
  if (raw === undefined || raw === null) return { codes: null, error: null };
  if (!Array.isArray(raw)) {
    return { codes: null, error: 'seat_codes must be an array of seat code strings.' };
  }
  const unique = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim() || item.trim().length > 20) {
      return { codes: null, error: 'Each seat code must be a non-empty string (max 20 chars).' };
    }
    const code = item.trim().toUpperCase();
    if (!seen.has(code)) {
      seen.add(code);
      unique.push(code);
    }
  }
  if (unique.length === 0) {
    return { codes: null, error: 'Select at least one seat to hold.' };
  }
  return { codes: unique, error: null };
}

function normalizePaymentMethod(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { method: 'UPI', error: null };
  }
  if (typeof raw !== 'string') {
    return { method: null, error: 'payment_method must be UPI, Card, or NetBanking.' };
  }
  const normalized = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!PAYMENT_METHODS.has(normalized)) {
    return { method: null, error: 'payment_method must be one of: UPI, Card, NetBanking.' };
  }
  const displayMap = { UPI: 'UPI', CARD: 'Card', NETBANKING: 'NetBanking' };
  return { method: displayMap[normalized], error: null };
}

function getHoldTtlSeconds() {
  const configured = Number(process.env.HOLD_TTL_SECONDS);
  if (Number.isFinite(configured) && configured > 0) {
    return Math.floor(configured);
  }
  return 120;
}

function serializeHold(row) {
  return {
    ...row,
    seat_codes: Array.isArray(row.seat_codes) ? row.seat_codes : [],
    total_price: Number(row.total_price || 0),
  };
}

function serializeBooking(row) {
  return {
    ...row,
    seat_codes: Array.isArray(row.seat_codes) ? row.seat_codes : [],
    unit_price: Number(row.unit_price || 0),
    total_amount: Number(row.total_amount || 0),
  };
}

// POST /api/holds - Atomic seat hold (G1) supporting exact seat_codes OR seats_count + optional Idempotency-Key (G3)
router.post('/', authenticate, async (req, res, next) => {
  const eventId = parsePositiveInt(req.body?.event_id);
  if (!eventId) {
    return res.status(400).json({ error: 'event_id must be a positive integer.' });
  }

  const { codes: requestedSeatCodes, error: seatCodesError } = parseSeatCodes(req.body?.seat_codes);
  if (seatCodesError) {
    return res.status(400).json({ error: seatCodesError });
  }

  let seatsCount = requestedSeatCodes ? requestedSeatCodes.length : parsePositiveInt(req.body?.seats_count);
  if (!seatsCount) {
    return res.status(400).json({ error: 'seats_count must be a positive integer or provide seat_codes.' });
  }

  const { key: idempotencyKey, error: idemError } = extractIdempotencyKey(req);
  if (idemError) {
    return res.status(400).json({ error: idemError });
  }

  const ttlSeconds = getHoldTtlSeconds();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    if (idempotencyKey) {
      const cached = await lockAndFindIdempotentResponse(
        client,
        req.user.id,
        'create_hold',
        idempotencyKey
      );
      if (cached) {
        await client.query('ROLLBACK');
        return res.status(200).json({
          ...cached.responseBody,
          idempotent_replay: true,
        });
      }
    }

    // G2: Ensure any lapsed holds release their seats before checking/updating capacity
    await releaseExpiredHolds(client);

    // Fetch event metadata (existence check + ensure seat map exists for legacy events)
    const eventMetaRes = await client.query('SELECT * FROM events WHERE id = $1', [eventId]);
    if (eventMetaRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Event not found.' });
    }
    const eventMeta = eventMetaRes.rows[0];
    await ensureEventSeats(client, eventMeta);

    let lockedSeatRows = [];

    if (requestedSeatCodes) {
      // Lock the exact requested seat rows in deterministic order to avoid deadlocks
      const seatsRes = await client.query(
        `SELECT id, seat_code, price, status
         FROM event_seats
         WHERE event_id = $1 AND UPPER(seat_code) = ANY($2::text[])
         ORDER BY id ASC
         FOR UPDATE`,
        [eventId, requestedSeatCodes]
      );

      if (seatsRes.rowCount !== requestedSeatCodes.length) {
        const foundSet = new Set(seatsRes.rows.map((r) => r.seat_code.toUpperCase()));
        const invalid = requestedSeatCodes.filter((c) => !foundSet.has(c));
        await client.query('ROLLBACK');
        return res.status(400).json({
          error: `Invalid seat code(s) for this event: ${invalid.join(', ')}`,
        });
      }

      const unavailable = seatsRes.rows.filter((r) => r.status !== 'AVAILABLE');
      if (unavailable.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: `Seat(s) already held or booked: ${unavailable.map((s) => s.seat_code).join(', ')}`,
          conflicting_seats: unavailable.map((s) => s.seat_code),
        });
      }

      lockedSeatRows = seatsRes.rows;
    }

    // G1: Atomic conditional update inside PostgreSQL; never decide capacity via JS if check
    const updateEventResult = await client.query(
      `UPDATE events
       SET available_seats = available_seats - $1
       WHERE id = $2 AND available_seats >= $1
       RETURNING *`,
      [seatsCount, eventId]
    );

    if (updateEventResult.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Not enough seats available for this event.' });
    }

    if (!requestedSeatCodes) {
      // Count-only hold: atomically pick `seatsCount` available seats to keep seat_map aligned
      const pickedRes = await client.query(
        `SELECT id, seat_code, price, status
         FROM event_seats
         WHERE event_id = $1 AND status = 'AVAILABLE'
         ORDER BY id ASC
         LIMIT $2
         FOR UPDATE SKIP LOCKED`,
        [eventId, seatsCount]
      );

      if (pickedRes.rowCount < seatsCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Not enough seats available for this event.' });
      }
      lockedSeatRows = pickedRes.rows;
    }

    const seatCodes = lockedSeatRows.map((s) => s.seat_code);
    const seatIds = lockedSeatRows.map((s) => s.id);
    const totalPrice = Number(
      lockedSeatRows.reduce((sum, s) => sum + Number(s.price || 0), 0).toFixed(2)
    );

    const holdResult = await client.query(
      `INSERT INTO holds (event_id, user_id, seats_count, seat_codes, total_price, status, expires_at)
       VALUES ($1, $2, $3, $4::text[], $5, 'ACTIVE', NOW() + ($6 * INTERVAL '1 second'))
       RETURNING *`,
      [eventId, req.user.id, seatsCount, seatCodes, totalPrice, ttlSeconds]
    );

    const createdHold = serializeHold(holdResult.rows[0]);

    await client.query(
      `UPDATE event_seats
       SET status = 'HELD',
           hold_id = $1
       WHERE id = ANY($2::int[])`,
      [createdHold.id, seatIds]
    );

    const payload = {
      hold: createdHold,
      available_seats: updateEventResult.rows[0].available_seats,
      idempotent_replay: false,
    };

    if (idempotencyKey) {
      await saveIdempotentResponse(client, req.user.id, 'create_hold', idempotencyKey, 201, payload);
    }

    await client.query('COMMIT');
    return res.status(201).json(payload);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    return next(err);
  } finally {
    client.release();
  }
});

// POST /api/holds/:id/confirm - Idempotent, Owner-Only Confirm with Simulated Payment Receipt (G3 & G4)
router.post('/:id/confirm', authenticate, async (req, res, next) => {
  const holdId = parsePositiveInt(req.params.id);
  if (!holdId) {
    return res.status(400).json({ error: 'Invalid hold ID.' });
  }

  const { key: idempotencyKey, error: idemError } = extractIdempotencyKey(req);
  if (idemError || !idempotencyKey) {
    return res.status(400).json({
      error:
        idemError ||
        'A non-empty idempotency_key (header Idempotency-Key or body.idempotency_key, max 255 chars) is required.',
    });
  }

  const { method: paymentMethod, error: paymentError } = normalizePaymentMethod(
    req.body?.payment_method
  );
  if (paymentError) {
    return res.status(400).json({ error: paymentError });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // G3: Fast-path check for an existing booking with this idempotency_key
    const existingResult = await client.query(
      'SELECT * FROM bookings WHERE idempotency_key = $1',
      [idempotencyKey]
    );

    if (existingResult.rowCount > 0) {
      const existingBooking = serializeBooking(existingResult.rows[0]);
      await client.query('ROLLBACK');
      if (existingBooking.user_id !== req.user.id) {
        return res.status(403).json({ error: 'Forbidden: you do not own this booking.' });
      }
      if (existingBooking.hold_id !== holdId) {
        return res.status(409).json({
          error: 'Idempotency key was already used for a different hold.',
        });
      }
      return res.status(200).json({
        booking: existingBooking,
        idempotent_replay: true,
      });
    }

    // G2: Expire any lapsed holds before validating this hold
    await releaseExpiredHolds(client);

    // Lock the hold row to serialize concurrent confirm/cancel attempts on this hold
    const holdResult = await client.query('SELECT * FROM holds WHERE id = $1 FOR UPDATE', [holdId]);
    if (holdResult.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Hold not found.' });
    }

    const hold = holdResult.rows[0];

    // G4: Strict server-side ownership enforcement
    if (hold.user_id !== req.user.id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Forbidden: you can only confirm your own hold.' });
    }

    // Re-check idempotency_key after acquiring the row lock in case a concurrent
    // request with the same key committed while we were waiting on FOR UPDATE.
    const postLockExisting = await client.query(
      'SELECT * FROM bookings WHERE idempotency_key = $1',
      [idempotencyKey]
    );

    if (postLockExisting.rowCount > 0) {
      const existingBooking = serializeBooking(postLockExisting.rows[0]);
      await client.query('ROLLBACK');
      if (existingBooking.user_id !== req.user.id) {
        return res.status(403).json({ error: 'Forbidden: you do not own this booking.' });
      }
      if (existingBooking.hold_id !== holdId) {
        return res.status(409).json({
          error: 'Idempotency key was already used for a different hold.',
        });
      }
      return res.status(200).json({
        booking: existingBooking,
        idempotent_replay: true,
      });
    }

    if (hold.status !== 'ACTIVE' || new Date(hold.expires_at) <= new Date()) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: `Cannot confirm hold because its status is ${hold.status}.`,
      });
    }

    // Authoritative price calculation from held seat prices or event base ticket_price
    let totalAmount = Number(hold.total_price || 0);
    if (totalAmount <= 0) {
      const eventResult = await client.query('SELECT ticket_price FROM events WHERE id = $1', [
        hold.event_id,
      ]);
      const basePrice = Number(eventResult.rows[0]?.ticket_price || 0);
      totalAmount = Number((basePrice * hold.seats_count).toFixed(2));
    }
    const unitPrice = Number((totalAmount / hold.seats_count).toFixed(2));
    const seatCodes = Array.isArray(hold.seat_codes) ? hold.seat_codes : [];
    const bookingRef = `FSB-${String(hold.event_id).padStart(2, '0')}-${hold.id}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    await client.query(`UPDATE holds SET status = 'CONFIRMED' WHERE id = $1`, [holdId]);

    const bookingResult = await client.query(
      `INSERT INTO bookings (
         hold_id, event_id, user_id, seats_count, seat_codes, idempotency_key,
         payment_method, payment_status, unit_price, total_amount, booking_ref, status
       )
       VALUES ($1, $2, $3, $4, $5::text[], $6, $7, 'PAID', $8, $9, $10, 'CONFIRMED')
       RETURNING *`,
      [
        hold.id,
        hold.event_id,
        req.user.id,
        hold.seats_count,
        seatCodes,
        idempotencyKey,
        paymentMethod,
        unitPrice,
        totalAmount,
        bookingRef,
      ]
    );

    const createdBooking = serializeBooking(bookingResult.rows[0]);

    await client.query(
      `UPDATE event_seats
       SET status = 'BOOKED',
           booking_id = $1
       WHERE hold_id = $2`,
      [createdBooking.id, hold.id]
    );

    await client.query('COMMIT');

    return res.status(201).json({
      booking: createdBooking,
      idempotent_replay: false,
    });
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }

    if (err.code === '23505') {
      const fallback = await pool.query('SELECT * FROM bookings WHERE idempotency_key = $1', [
        idempotencyKey,
      ]);
      if (fallback.rowCount > 0) {
        const existingBooking = serializeBooking(fallback.rows[0]);
        if (existingBooking.user_id !== req.user.id) {
          return res.status(403).json({ error: 'Forbidden: you do not own this booking.' });
        }
        if (existingBooking.hold_id !== holdId) {
          return res.status(409).json({
            error: 'Idempotency key was already used for a different hold.',
          });
        }
        return res.status(200).json({
          booking: existingBooking,
          idempotent_replay: true,
        });
      }
    }

    return next(err);
  } finally {
    client.release();
  }
});

// POST /api/holds/:id/cancel - Owner-Only Hold Cancellation (G4 & G5) with optional Idempotency-Key (G3)
router.post('/:id/cancel', authenticate, async (req, res, next) => {
  const holdId = parsePositiveInt(req.params.id);
  if (!holdId) {
    return res.status(400).json({ error: 'Invalid hold ID.' });
  }

  const { key: idempotencyKey, error: idemError } = extractIdempotencyKey(req);
  if (idemError) {
    return res.status(400).json({ error: idemError });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    if (idempotencyKey) {
      const cached = await lockAndFindIdempotentResponse(
        client,
        req.user.id,
        `cancel_hold:${holdId}`,
        idempotencyKey
      );
      if (cached) {
        await client.query('ROLLBACK');
        return res.status(200).json({
          ...cached.responseBody,
          idempotent_replay: true,
        });
      }
    }

    await releaseExpiredHolds(client);

    const holdResult = await client.query('SELECT * FROM holds WHERE id = $1 FOR UPDATE', [holdId]);
    if (holdResult.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Hold not found.' });
    }

    const hold = holdResult.rows[0];

    // G4: Strict server-side ownership enforcement
    if (hold.user_id !== req.user.id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Forbidden: you can only cancel your own hold.' });
    }

    if (hold.status !== 'ACTIVE') {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: `Only ACTIVE holds can be cancelled (current status: ${hold.status}).`,
      });
    }

    const updatedHoldResult = await client.query(
      `UPDATE holds SET status = 'CANCELLED' WHERE id = $1 RETURNING *`,
      [holdId]
    );

    await client.query(
      `UPDATE event_seats
       SET status = 'AVAILABLE',
           hold_id = NULL
       WHERE hold_id = $1 AND status = 'HELD'`,
      [holdId]
    );

    const updatedEventResult = await client.query(
      `UPDATE events
       SET available_seats = available_seats + $1
       WHERE id = $2
       RETURNING available_seats`,
      [hold.seats_count, hold.event_id]
    );

    const payload = {
      hold: serializeHold(updatedHoldResult.rows[0]),
      available_seats: updatedEventResult.rows[0].available_seats,
      idempotent_replay: false,
    };

    if (idempotencyKey) {
      await saveIdempotentResponse(
        client,
        req.user.id,
        `cancel_hold:${holdId}`,
        idempotencyKey,
        200,
        payload
      );
    }

    await client.query('COMMIT');
    return res.status(200).json(payload);
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    return next(err);
  } finally {
    client.release();
  }
});

module.exports = router;
