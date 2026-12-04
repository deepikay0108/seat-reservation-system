const express = require('express');
const { pool } = require('../config/db');
const { authenticate } = require('../middleware/auth');
const { releaseExpiredHolds } = require('../services/holdExpiry');

const router = express.Router();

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

function getHoldTtlSeconds() {
  const configured = Number(process.env.HOLD_TTL_SECONDS);
  if (Number.isFinite(configured) && configured > 0) {
    return Math.floor(configured);
  }
  return 120;
}

// POST /api/holds - Atomic seat hold (G1)
router.post('/', authenticate, async (req, res, next) => {
  const eventId = parsePositiveInt(req.body?.event_id);
  const seatsCount = parsePositiveInt(req.body?.seats_count);

  if (!eventId) {
    return res.status(400).json({ error: 'event_id must be a positive integer.' });
  }
  if (!seatsCount) {
    return res.status(400).json({ error: 'seats_count must be a positive integer.' });
  }

  const ttlSeconds = getHoldTtlSeconds();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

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

    await client.query('COMMIT');

    return res.status(201).json({
      hold: holdResult.rows[0],
      available_seats: updateEventResult.rows[0].available_seats,
    });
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

// POST /api/holds/:id/confirm - Idempotent, Owner-Only Confirm (G3 & G4)
router.post('/:id/confirm', authenticate, async (req, res, next) => {
  const holdId = parsePositiveInt(req.params.id);
  if (!holdId) {
    return res.status(400).json({ error: 'Invalid hold ID.' });
  }

  const rawKey = req.headers['idempotency-key'] ?? req.body?.idempotency_key;
  const idempotencyKey = typeof rawKey === 'string' ? rawKey.trim() : '';

  if (!idempotencyKey || idempotencyKey.length > 255) {
    return res.status(400).json({
      error: 'A non-empty idempotency_key (header Idempotency-Key or body.idempotency_key, max 255 chars) is required.',
    });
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
      const existingBooking = existingResult.rows[0];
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
      const existingBooking = postLockExisting.rows[0];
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

    await client.query(`UPDATE holds SET status = 'CONFIRMED' WHERE id = $1`, [holdId]);

    const bookingResult = await client.query(
      `INSERT INTO bookings (hold_id, event_id, user_id, seats_count, idempotency_key, status)
       VALUES ($1, $2, $3, $4, $5, 'CONFIRMED')
       RETURNING *`,
      [hold.id, hold.event_id, req.user.id, hold.seats_count, idempotencyKey]
    );

    await client.query('COMMIT');

    return res.status(201).json({
      booking: bookingResult.rows[0],
      idempotent_replay: false,
    });
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }

    if (err.code === '23505') {
      // Unique constraint fallback in case of concurrent insert race on idempotency_key
      const fallback = await pool.query('SELECT * FROM bookings WHERE idempotency_key = $1', [
        idempotencyKey,
      ]);
      if (fallback.rowCount > 0) {
        const existingBooking = fallback.rows[0];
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

// POST /api/holds/:id/cancel - Owner-Only Hold Cancellation (G4 & G5)
router.post('/:id/cancel', authenticate, async (req, res, next) => {
  const holdId = parsePositiveInt(req.params.id);
  if (!holdId) {
    return res.status(400).json({ error: 'Invalid hold ID.' });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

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

    await client.query('COMMIT');

    return res.status(200).json({
      hold: updatedHoldResult.rows[0],
      available_seats: updatedEventResult.rows[0].available_seats,
    });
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
