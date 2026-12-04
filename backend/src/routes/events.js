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

router.get('/', authenticate, async (req, res, next) => {
  try {
    await releaseExpiredHolds();

    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    const city = typeof req.query.city === 'string' ? req.query.city.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category.trim() : '';

    const conditions = [];
    const params = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(e.title ILIKE $${params.length} OR COALESCE(e.description, '') ILIKE $${params.length})`);
    }
    if (city && city.toLowerCase() !== 'all') {
      params.push(city);
      conditions.push(`LOWER(e.city) = LOWER($${params.length})`);
    }
    if (category && category.toLowerCase() !== 'all') {
      params.push(category);
      conditions.push(`LOWER(e.category) = LOWER($${params.length})`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await pool.query(
      `SELECT
         e.id,
         e.title,
         e.description,
         e.city,
         e.category,
         e.event_date,
         e.total_capacity,
         e.available_seats,
         e.created_by,
         e.created_at,
         COALESCE((
           SELECT SUM(h.seats_count)::INT
           FROM holds h
           WHERE h.event_id = e.id AND h.status = 'ACTIVE'
         ), 0) AS active_holds,
         COALESCE((
           SELECT SUM(b.seats_count)::INT
           FROM bookings b
           WHERE b.event_id = e.id AND b.status = 'CONFIRMED'
         ), 0) AS confirmed_bookings
       FROM events e
       ${whereClause}
       ORDER BY e.event_date ASC, e.id DESC`,
      params
    );

    const events = result.rows.map((ev) => ({
      ...ev,
      reconciled:
        Number(ev.available_seats) + Number(ev.active_holds) + Number(ev.confirmed_bookings) ===
        Number(ev.total_capacity),
    }));

    return res.status(200).json({ events });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const eventId = parsePositiveInt(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: 'Invalid event ID.' });
    }

    await releaseExpiredHolds();

    const result = await pool.query(
      `SELECT
         e.id,
         e.title,
         e.description,
         e.city,
         e.category,
         e.event_date,
         e.total_capacity,
         e.available_seats,
         e.created_by,
         e.created_at,
         COALESCE((
           SELECT SUM(h.seats_count)::INT
           FROM holds h
           WHERE h.event_id = e.id AND h.status = 'ACTIVE'
         ), 0) AS active_holds,
         COALESCE((
           SELECT SUM(b.seats_count)::INT
           FROM bookings b
           WHERE b.event_id = e.id AND b.status = 'CONFIRMED'
         ), 0) AS confirmed_bookings
       FROM events e
       WHERE e.id = $1`,
      [eventId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    const ev = result.rows[0];
    return res.status(200).json({
      event: {
        ...ev,
        reconciled:
          Number(ev.available_seats) + Number(ev.active_holds) + Number(ev.confirmed_bookings) ===
          Number(ev.total_capacity),
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post('/', authenticate, async (req, res, next) => {
  try {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
    const city = typeof req.body?.city === 'string' ? req.body.city.trim() : '';
    const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
    const eventDateRaw = req.body?.event_date;
    const totalCapacity = parsePositiveInt(req.body?.total_capacity);

    if (!title) {
      return res.status(400).json({ error: 'Event title is required.' });
    }
    if (!city) {
      return res.status(400).json({ error: 'City is required.' });
    }
    if (!category) {
      return res.status(400).json({ error: 'Category is required.' });
    }
    if (!eventDateRaw || Number.isNaN(Date.parse(eventDateRaw))) {
      return res.status(400).json({ error: 'A valid event_date (ISO timestamp) is required.' });
    }
    if (!totalCapacity) {
      return res.status(400).json({ error: 'total_capacity must be a positive integer.' });
    }

    const eventDate = new Date(eventDateRaw).toISOString();

    const result = await pool.query(
      `INSERT INTO events (title, description, city, category, event_date, total_capacity, available_seats, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7)
       RETURNING *`,
      [title, description || null, city, category, eventDate, totalCapacity, req.user.id]
    );

    const created = result.rows[0];
    return res.status(201).json({
      event: {
        ...created,
        active_holds: 0,
        confirmed_bookings: 0,
        reconciled: true,
      },
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
