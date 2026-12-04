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

// GET /api/my-bookings
router.get('/my-bookings', authenticate, async (req, res, next) => {
  try {
    await releaseExpiredHolds();

    const holdsResult = await pool.query(
      `SELECT
         h.id,
         h.event_id,
         h.user_id,
         h.seats_count,
         h.status,
         h.expires_at,
         h.created_at,
         e.title AS event_title,
         e.city AS event_city,
         e.category AS event_category,
         e.event_date AS event_date,
         e.total_capacity,
         e.available_seats
       FROM holds h
       JOIN events e ON e.id = h.event_id
       WHERE h.user_id = $1
       ORDER BY h.created_at DESC`,
      [req.user.id]
    );

    const bookingsResult = await pool.query(
      `SELECT
         b.id,
         b.hold_id,
         b.event_id,
         b.user_id,
         b.seats_count,
         b.idempotency_key,
         b.status,
         b.created_at,
         e.title AS event_title,
         e.city AS event_city,
         e.category AS event_category,
         e.event_date AS event_date,
         e.total_capacity,
         e.available_seats
       FROM bookings b
       JOIN events e ON e.id = b.event_id
       WHERE b.user_id = $1
       ORDER BY b.created_at DESC`,
      [req.user.id]
    );

    return res.status(200).json({
      holds: holdsResult.rows,
      bookings: bookingsResult.rows,
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/bookings/:id/cancel - Owner-Only Booking Cancellation (G4 & G5)
router.post('/bookings/:id/cancel', authenticate, async (req, res, next) => {
  const bookingId = parsePositiveInt(req.params.id);
  if (!bookingId) {
    return res.status(400).json({ error: 'Invalid booking ID.' });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const bookingResult = await client.query(
      'SELECT * FROM bookings WHERE id = $1 FOR UPDATE',
      [bookingId]
    );

    if (bookingResult.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Booking not found.' });
    }

    const booking = bookingResult.rows[0];

    // G4: Strict server-side ownership enforcement
    if (booking.user_id !== req.user.id) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'Forbidden: you can only cancel your own booking.' });
    }

    if (booking.status !== 'CONFIRMED') {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: `Only CONFIRMED bookings can be cancelled (current status: ${booking.status}).`,
      });
    }

    const updatedBookingResult = await client.query(
      `UPDATE bookings SET status = 'CANCELLED' WHERE id = $1 RETURNING *`,
      [bookingId]
    );

    const updatedEventResult = await client.query(
      `UPDATE events
       SET available_seats = available_seats + $1
       WHERE id = $2
       RETURNING available_seats`,
      [booking.seats_count, booking.event_id]
    );

    await client.query('COMMIT');

    return res.status(200).json({
      booking: updatedBookingResult.rows[0],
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
