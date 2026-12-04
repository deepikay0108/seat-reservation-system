const express = require('express');
const { pool } = require('../config/db');
const { authenticate } = require('../middleware/auth');
const { releaseExpiredHolds } = require('../services/holdExpiry');

const router = express.Router();

const SAMPLE_EVENTS = [
  {
    title: 'Deccan Indie & Synth Night',
    description: 'Live electronic and indie music showcase with curated visual projections.',
    city: 'Hyderabad',
    category: 'Music',
    venue: 'Hitex Open Air Arena, Madhapur',
    ticket_price: 799,
    days_ahead: 4,
    total_capacity: 40,
  },
  {
    title: 'Distributed Systems & Concurrency Summit',
    description: 'Deep-dive engineering talks on PostgreSQL locks, queues, and fault tolerance.',
    city: 'Bangalore',
    category: 'Tech',
    venue: 'NIMHANS Convention Centre, Hosur Rd',
    ticket_price: 1299,
    days_ahead: 7,
    total_capacity: 60,
  },
  {
    title: 'Pottery & Contemporary Printmaking Workshop',
    description: 'Hands-on weekend studio session with all clay and linocut materials included.',
    city: 'Hyderabad',
    category: 'Arts',
    venue: 'Kalakriti Art Gallery, Banjara Hills',
    ticket_price: 599,
    days_ahead: 3,
    total_capacity: 15,
  },
  {
    title: 'Bangalore Midnight Premier Futsal Cup',
    description: 'Floodlit 5v5 knockout tournament finals with courtside seating.',
    city: 'Bangalore',
    category: 'Sports',
    venue: 'Play Arena, Sarjapur Road',
    ticket_price: 399,
    days_ahead: 5,
    total_capacity: 30,
  },
];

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

function parseNonNegativePrice(value) {
  if (value === undefined || value === null || value === '') {
    return 0;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > 10000000) {
    return null;
  }
  return Number(num.toFixed(2));
}

function serializeEvent(ev) {
  const totalCapacity = Number(ev.total_capacity);
  const availableSeats = Number(ev.available_seats);
  const activeHolds = Number(ev.active_holds || 0);
  const confirmedBookings = Number(ev.confirmed_bookings || 0);
  const accountedSeats = availableSeats + activeHolds + confirmedBookings;
  const drift = totalCapacity - accountedSeats;

  return {
    ...ev,
    ticket_price: Number(ev.ticket_price || 0),
    total_capacity: totalCapacity,
    available_seats: availableSeats,
    active_holds: activeHolds,
    confirmed_bookings: confirmedBookings,
    accounted_seats: accountedSeats,
    drift,
    reconciled: drift === 0,
  };
}

const EVENT_WITH_COUNTS_SELECT = `
  SELECT
    e.id,
    e.title,
    e.description,
    e.city,
    e.category,
    e.venue,
    e.ticket_price,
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
`;

// G5: System-wide reconciliation check
router.get('/reconciliation', authenticate, async (req, res, next) => {
  try {
    await releaseExpiredHolds();

    const result = await pool.query(
      `${EVENT_WITH_COUNTS_SELECT}
       ORDER BY e.id ASC`
    );

    const events = result.rows.map((row) => {
      const ev = serializeEvent(row);
      return {
        event_id: ev.id,
        title: ev.title,
        total_capacity: ev.total_capacity,
        available_seats: ev.available_seats,
        active_holds: ev.active_holds,
        confirmed_bookings: ev.confirmed_bookings,
        accounted_seats: ev.accounted_seats,
        drift: ev.drift,
        reconciled: ev.reconciled,
      };
    });

    const totalDrift = events.reduce((sum, ev) => sum + Math.abs(ev.drift), 0);
    return res.status(200).json({
      all_reconciled: events.every((ev) => ev.reconciled),
      total_events: events.length,
      total_drift: totalDrift,
      checked_at: new Date().toISOString(),
      events,
    });
  } catch (err) {
    return next(err);
  }
});

// Sample event seeder for quick demo / testing
router.post('/seed', authenticate, async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const inserted = [];
    for (const sample of SAMPLE_EVENTS) {
      const exists = await client.query(
        'SELECT id FROM events WHERE LOWER(title) = LOWER($1) LIMIT 1',
        [sample.title]
      );
      if (exists.rowCount > 0) {
        continue;
      }

      const eventDate = new Date(Date.now() + sample.days_ahead * 24 * 60 * 60 * 1000).toISOString();
      const created = await client.query(
        `INSERT INTO events (
           title, description, city, category, venue, ticket_price, event_date,
           total_capacity, available_seats, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9)
         RETURNING *`,
        [
          sample.title,
          sample.description,
          sample.city,
          sample.category,
          sample.venue,
          sample.ticket_price,
          eventDate,
          sample.total_capacity,
          req.user.id,
        ]
      );
      inserted.push(serializeEvent({ ...created.rows[0], active_holds: 0, confirmed_bookings: 0 }));
    }

    await client.query('COMMIT');
    return res.status(201).json({
      inserted_count: inserted.length,
      events: inserted,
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
      conditions.push(
        `(e.title ILIKE $${params.length} OR COALESCE(e.description, '') ILIKE $${params.length} OR COALESCE(e.venue, '') ILIKE $${params.length})`
      );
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
      `${EVENT_WITH_COUNTS_SELECT}
       ${whereClause}
       ORDER BY e.event_date ASC, e.id DESC`,
      params
    );

    const events = result.rows.map(serializeEvent);
    return res.status(200).json({ events });
  } catch (err) {
    return next(err);
  }
});

router.get('/:id/reconciliation', authenticate, async (req, res, next) => {
  try {
    const eventId = parsePositiveInt(req.params.id);
    if (!eventId) {
      return res.status(400).json({ error: 'Invalid event ID.' });
    }

    await releaseExpiredHolds();

    const result = await pool.query(
      `${EVENT_WITH_COUNTS_SELECT}
       WHERE e.id = $1`,
      [eventId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    const ev = serializeEvent(result.rows[0]);
    return res.status(200).json({
      event_id: ev.id,
      title: ev.title,
      total_capacity: ev.total_capacity,
      available_seats: ev.available_seats,
      active_holds: ev.active_holds,
      confirmed_bookings: ev.confirmed_bookings,
      accounted_seats: ev.accounted_seats,
      drift: ev.drift,
      reconciled: ev.reconciled,
      checked_at: new Date().toISOString(),
    });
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
      `${EVENT_WITH_COUNTS_SELECT}
       WHERE e.id = $1`,
      [eventId]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    return res.status(200).json({ event: serializeEvent(result.rows[0]) });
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
    const venueRaw = typeof req.body?.venue === 'string' ? req.body.venue.trim() : '';
    const venue = venueRaw || 'Main Venue';
    const ticketPrice = parseNonNegativePrice(req.body?.ticket_price);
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
    if (ticketPrice === null) {
      return res.status(400).json({ error: 'ticket_price must be a non-negative number.' });
    }
    if (!eventDateRaw || Number.isNaN(Date.parse(eventDateRaw))) {
      return res.status(400).json({ error: 'A valid event_date (ISO timestamp) is required.' });
    }
    if (!totalCapacity) {
      return res.status(400).json({ error: 'total_capacity must be a positive integer.' });
    }

    const eventDate = new Date(eventDateRaw).toISOString();

    const result = await pool.query(
      `INSERT INTO events (
         title, description, city, category, venue, ticket_price, event_date,
         total_capacity, available_seats, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, $9)
       RETURNING *`,
      [title, description || null, city, category, venue, ticketPrice, eventDate, totalCapacity, req.user.id]
    );

    const created = result.rows[0];
    return res.status(201).json({
      event: serializeEvent({ ...created, active_holds: 0, confirmed_bookings: 0 }),
    });
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
