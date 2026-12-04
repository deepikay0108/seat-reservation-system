const crypto = require('crypto');
const express = require('express');
const { pool } = require('../config/db');
const { authenticate } = require('../middleware/auth');
const { releaseExpiredHolds } = require('../services/holdExpiry');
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

function normalizePaymentMethod(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { method: 'UPI', error: null };
  }
  if (typeof raw !== 'string') {
    return { method: null, error: 'payment_method must be UPI, Card, or NetBanking.' };
  }
  const normalized = raw.trim().toUpperCase();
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

function serializeBooking(row) {
  return {
    ...row,
    unit_price: Number(row.unit_price || 0),
    total_amount: Number(row.total_amount || 0),
  };
}

// POST /api/holds - Atomic seat hold (G1) with optional Idempotency-Key (G3)
router.post('/', authenticate, async (req, res, next) => {
  const eventId = parsePositiveInt(req.body?.event_id);
  const seatsCount = parsePositiveInt(req.body?.seats_count);

  if (!eventId) {
    return res.status(400).json({ error: 'event_id must be a positive integer.' });
  }
  if (!seatsCount) {
    return res.status(400).json({ error: 'seats_count must be a positive integer.' });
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

    // G1: Atomic conditional update inside PostgreSQL; never check availability in JS first
    const updateEventResult = await client.query(
      `UPDATE events
       SET available_seats = available_seats - $1
       WHERE id = $2 AND available_seats >= $1
       RETURNING *`,
      [seatsCount, eventId]
    );

    if (updateEventResult.rowCount === 0) {
      const existsResult = await client.query('SELECT id FROM events WHERE id = $1', [eventId]);
      await client.query('ROLLBACK');
      if (existsResult.rowCount === 0) {
        return res.status(404).json({ error: 'Event not found.' });
      }
      return res.status(409).json({ error: 'Not enough seats available for this event.' });
    }

    const holdResult = await client.query(
      `INSERT INTO holds (event_id, user_id, seats_count, status, expires_at)
       VALUES ($1, $2, $3, 'ACTIVE', NOW() + ($4 * INTERVAL '1 second'))
       RETURNING *`,
      [eventId, req.user.id, seatsCount, ttlSeconds]
    );

    const payload = {
      hold: holdResult.rows[0],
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

    // Fetch authoritative unit ticket price from PostgreSQL
    const eventResult = await client.query('SELECT ticket_price FROM events WHERE id = $1', [
      hold.event_id,
    ]);
    const unitPrice = Number(eventResult.rows[0]?.ticket_price || 0);
    const totalAmount = Number((unitPrice * hold.seats_count).toFixed(2));
    const bookingRef = `FSB-${String(hold.event_id).padStart(2, '0')}-${hold.id}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    await client.query(`UPDATE holds SET status = 'CONFIRMED' WHERE id = $1`, [holdId]);

    const bookingResult = await client.query(
      `INSERT INTO bookings (
         hold_id, event_id, user_id, seats_count, idempotency_key,
         payment_method, payment_status, unit_price, total_amount, booking_ref, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, 'PAID', $7, $8, $9, 'CONFIRMED')
       RETURNING *`,
      [
        hold.id,
        hold.event_id,
        req.user.id,
        hold.seats_count,
        idempotencyKey,
        paymentMethod,
        unitPrice,
        totalAmount,
        bookingRef,
      ]
    );

    await client.query('COMMIT');

    return res.status(201).json({
      booking: serializeBooking(bookingResult.rows[0]),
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

    const updatedEventResult = await client.query(
      `UPDATE events
       SET available_seats = available_seats + $1
       WHERE id = $2
       RETURNING available_seats`,
      [hold.seats_count, hold.event_id]
    );

    const payload = {
      hold: updatedHoldResult.rows[0],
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
