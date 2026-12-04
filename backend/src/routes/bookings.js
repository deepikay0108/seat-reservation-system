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
         h.seat_codes,
         h.total_price,
         h.status,
         h.expires_at,
         h.created_at,
         e.title AS event_title,
         e.city AS event_city,
         e.category AS event_category,
         e.venue AS event_venue,
         e.layout_type AS event_layout_type,
         e.poster_key AS event_poster_key,
         e.image_url AS event_image_url,
         e.ticket_price AS event_ticket_price,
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
         b.seat_codes,
         b.idempotency_key,
         b.payment_method,
         b.payment_status,
         b.unit_price,
         b.total_amount,
         b.booking_ref,
         b.status,
         b.created_at,
         e.title AS event_title,
         e.city AS event_city,
         e.category AS event_category,
         e.venue AS event_venue,
         e.layout_type AS event_layout_type,
         e.poster_key AS event_poster_key,
         e.image_url AS event_image_url,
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
      holds: holdsResult.rows.map((h) => ({
        ...h,
        seat_codes: Array.isArray(h.seat_codes) ? h.seat_codes : [],
        total_price: Number(h.total_price || 0),
        event_ticket_price: Number(h.event_ticket_price || 0),
      })),
      bookings: bookingsResult.rows.map((b) => ({
        ...b,
        seat_codes: Array.isArray(b.seat_codes) ? b.seat_codes : [],
        unit_price: Number(b.unit_price || 0),
        total_amount: Number(b.total_amount || 0),
      })),
    });
  } catch (err) {
    return next(err);
  }
});

// POST /api/bookings/:id/cancel - Owner-Only Booking Cancellation (G4 & G5) with optional Idempotency-Key (G3)
router.post('/bookings/:id/cancel', authenticate, async (req, res, next) => {
  const bookingId = parsePositiveInt(req.params.id);
  if (!bookingId) {
    return res.status(400).json({ error: 'Invalid booking ID.' });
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
        `cancel_booking:${bookingId}`,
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

    await client.query(
      `UPDATE event_seats
       SET status = 'AVAILABLE',
           hold_id = NULL,
           booking_id = NULL
       WHERE booking_id = $1 AND status = 'BOOKED'`,
      [bookingId]
    );

    const updatedEventResult = await client.query(
      `UPDATE events
       SET available_seats = available_seats + $1
       WHERE id = $2
       RETURNING available_seats`,
      [booking.seats_count, booking.event_id]
    );

    const updated = updatedBookingResult.rows[0];
    const payload = {
      booking: {
        ...updated,
        seat_codes: Array.isArray(updated.seat_codes) ? updated.seat_codes : [],
        unit_price: Number(updated.unit_price || 0),
        total_amount: Number(updated.total_amount || 0),
      },
      available_seats: updatedEventResult.rows[0].available_seats,
      idempotent_replay: false,
    };

    if (idempotencyKey) {
      await saveIdempotentResponse(
        client,
        req.user.id,
        `cancel_booking:${bookingId}`,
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
