const express = require('express');
const { pool } = require('../config/db');
const { authenticate } = require('../middleware/auth');
const { releaseExpiredHolds } = require('../services/holdExpiry');
const { ensureEventSeats, normalizeLayoutType } = require('../services/seatLayout');

const router = express.Router();

const SAMPLE_EVENTS = [
  {
    title: 'Distributed Systems & High-Concurrency Architecture Summit',
    description:
      'Deep-dive engineering summit covering PostgreSQL row locks, idempotency keys, and zero-oversell booking architectures.',
    city: 'Hyderabad',
    category: 'Tech',
    venue: 'Hitex Convention Auditorium, Madhapur',
    layout_type: 'CONCERT',
    poster_key: 'distributed-systems',
    ticket_price: 1299,
    days_ahead: 4,
    total_capacity: 40,
  },
  {
    title: 'Smart City & Civic Governance Hackathon Demo Day',
    description:
      'Live civic-tech expo featuring urban transit, public safety, and real-time infrastructure teams pitching on the main stage.',
    city: 'Bangalore',
    category: 'Civic Tech',
    venue: 'IISc Civic Innovation Hall, Malleswaram',
    layout_type: 'CONCERT',
    poster_key: 'civic-hackathon',
    ticket_price: 499,
    days_ahead: 6,
    total_capacity: 48,
  },
  {
    title: 'Full-Stack Cloud & Edge Deployment Intensive',
    description:
      'Hands-on coding workshop building transactional APIs, edge static sites, and PostgreSQL migrations in collaborative pods.',
    city: 'Bangalore',
    category: 'Workshops',
    venue: 'Indiranagar Dev Lab & Studio, 100ft Rd',
    layout_type: 'WORKSHOP',
    poster_key: 'cloud-edge',
    ticket_price: 899,
    days_ahead: 3,
    total_capacity: 24,
  },
  {
    title: 'Indie Dev & Product Builder Meetup: Hyderabad & Bangalore',
    description:
      'Founders, systems builders, and indie hackers sharing product teardowns, scaling stories, and live lightning demos.',
    city: 'Hyderabad',
    category: 'Meetup',
    venue: 'T-Hub Phase 2 Tiered Amphitheatre, Raidurg',
    layout_type: 'CONCERT',
    poster_key: 'indie-meetup',
    ticket_price: 399,
    days_ahead: 5,
    total_capacity: 36,
  },
  {
    title: 'Live Systems & Incident Response Simulation Night',
    description:
      'Interactive production war-room simulation tackling lock contention, hold expiry storms, and zero-drift reconciliation.',
    city: 'Mumbai',
    category: 'Workshops',
    venue: 'BKC Engineering Arena, Bandra East',
    layout_type: 'CONCERT',
    poster_key: 'incident-sim',
    ticket_price: 699,
    days_ahead: 7,
    total_capacity: 32,
  },
  {
    title: 'Hyderabad → Bangalore Tech Express Sleeper Coach',
    description:
      'Overnight developer shuttle coach linking Hyderabad & Bangalore tech corridors with reserved window & aisle seats.',
    city: 'Hyderabad',
    category: 'Bus/Travel',
    venue: 'Gachibowli Tech Corridor Bay 4',
    layout_type: 'BUS',
    poster_key: 'tech-shuttle',
    ticket_price: 950,
    days_ahead: 2,
    total_capacity: 24,
  },
];

function inferPosterKey(rawPosterKey, category = '', layoutType = 'CONCERT') {
  if (typeof rawPosterKey === 'string' && rawPosterKey.trim()) {
    return rawPosterKey.trim().toLowerCase().slice(0, 60);
  }
  const cat = String(category || '').toLowerCase();
  if (layoutType === 'BUS' || cat.includes('bus') || cat.includes('travel')) return 'tech-shuttle';
  if (cat.includes('civic')) return 'civic-hackathon';
  if (cat.includes('meetup')) return 'indie-meetup';
  if (cat.includes('workshop') || cat.includes('cloud')) return 'cloud-edge';
  if (cat.includes('music') || cat.includes('comedy') || cat.includes('arts') || cat.includes('sports')) {
    return 'live-stage';
  }
  return 'distributed-systems';
}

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
    layout_type: ev.layout_type || 'CONCERT',
    poster_key: inferPosterKey(ev.poster_key, ev.category, ev.layout_type),
    image_url: ev.image_url || null,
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
    e.layout_type,
    e.poster_key,
    e.image_url,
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

// Public read-only highlights for the scrollable landing page (no user PII)
router.get('/public', async (req, res, next) => {
  try {
    await releaseExpiredHolds();

    const result = await pool.query(
      `SELECT
         e.id,
         e.title,
         e.description,
         e.city,
         e.category,
         e.venue,
         e.layout_type,
         e.poster_key,
         e.image_url,
         e.ticket_price,
         e.event_date,
         e.total_capacity,
         e.available_seats,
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
       ORDER BY e.event_date ASC, e.id DESC
       LIMIT 12`
    );

    const events = result.rows.map(serializeEvent);
    const stats = {
      totalEvents: events.length,
      totalSeatsAvailable: events.reduce((s, ev) => s + ev.available_seats, 0),
      totalConfirmedBookings: events.reduce((s, ev) => s + ev.confirmed_bookings, 0),
      allReconciled: events.every((ev) => ev.reconciled),
    };

    return res.status(200).json({ events, stats });
  } catch (err) {
    return next(err);
  }
});

// G5: System-wide reconciliation check (counters + seat-map rows)
router.get('/reconciliation', authenticate, async (req, res, next) => {
  try {
    await releaseExpiredHolds();

    const result = await pool.query(
      `SELECT
         e.id,
         e.title,
         e.total_capacity,
         e.available_seats,
         COALESCE((
           SELECT SUM(h.seats_count)::INT
           FROM holds h
           WHERE h.event_id = e.id AND h.status = 'ACTIVE'
         ), 0) AS active_holds,
         COALESCE((
           SELECT SUM(b.seats_count)::INT
           FROM bookings b
           WHERE b.event_id = e.id AND b.status = 'CONFIRMED'
         ), 0) AS confirmed_bookings,
         COALESCE((
           SELECT COUNT(*)::INT
           FROM event_seats es
           WHERE es.event_id = e.id
         ), 0) AS seat_map_total,
         COALESCE((
           SELECT COUNT(*)::INT
           FROM event_seats es
           WHERE es.event_id = e.id AND es.status = 'AVAILABLE'
         ), 0) AS seat_map_available,
         COALESCE((
           SELECT COUNT(*)::INT
           FROM event_seats es
           WHERE es.event_id = e.id AND es.status = 'HELD'
         ), 0) AS seat_map_held,
         COALESCE((
           SELECT COUNT(*)::INT
           FROM event_seats es
           WHERE es.event_id = e.id AND es.status = 'BOOKED'
         ), 0) AS seat_map_booked
       FROM events e
       ORDER BY e.id ASC`
    );

    const events = result.rows.map((row) => {
      const totalCapacity = Number(row.total_capacity);
      const availableSeats = Number(row.available_seats);
      const activeHolds = Number(row.active_holds);
      const confirmedBookings = Number(row.confirmed_bookings);
      const accountedSeats = availableSeats + activeHolds + confirmedBookings;
      const drift = totalCapacity - accountedSeats;

      const seatMapTotal = Number(row.seat_map_total);
      const seatMapAligned =
        seatMapTotal === 0 ||
        (seatMapTotal === totalCapacity &&
          Number(row.seat_map_available) === availableSeats &&
          Number(row.seat_map_held) === activeHolds &&
          Number(row.seat_map_booked) === confirmedBookings);

      return {
        event_id: row.id,
        title: row.title,
        total_capacity: totalCapacity,
        available_seats: availableSeats,
        active_holds: activeHolds,
        confirmed_bookings: confirmedBookings,
        accounted_seats: accountedSeats,
        drift,
        seat_map_aligned: seatMapAligned,
        reconciled: drift === 0 && seatMapAligned,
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

// Idempotent project event seeder (never duplicates on repeated clicks)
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
           title, description, city, category, venue, layout_type, poster_key, image_url,
           ticket_price, event_date, total_capacity, available_seats, created_by
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, $8, $9, $10, $10, $11)
         RETURNING *`,
        [
          sample.title,
          sample.description,
          sample.city,
          sample.category,
          sample.venue,
          sample.layout_type,
          sample.poster_key,
          sample.ticket_price,
          eventDate,
          sample.total_capacity,
          req.user.id,
        ]
      );
      const createdEvent = created.rows[0];
      await ensureEventSeats(client, createdEvent);
      inserted.push(serializeEvent({ ...createdEvent, active_holds: 0, confirmed_bookings: 0 }));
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

router.get('/:id/seats', authenticate, async (req, res, next) => {
  const eventId = parsePositiveInt(req.params.id);
  if (!eventId) {
    return res.status(400).json({ error: 'Invalid event ID.' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await releaseExpiredHolds(client);

    const eventResult = await client.query(
      `${EVENT_WITH_COUNTS_SELECT}
       WHERE e.id = $1`,
      [eventId]
    );

    if (eventResult.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Event not found.' });
    }

    const eventRow = eventResult.rows[0];
    await ensureEventSeats(client, eventRow);

    const seatsResult = await client.query(
      `SELECT
         es.id,
         es.seat_code,
         es.row_label,
         es.seat_number,
         es.tier,
         es.price,
         es.status,
         es.hold_id,
         h.user_id AS hold_user_id,
         h.expires_at AS hold_expires_at
       FROM event_seats es
       LEFT JOIN holds h ON h.id = es.hold_id
       WHERE es.event_id = $1
       ORDER BY es.id ASC`,
      [eventId]
    );

    await client.query('COMMIT');

    const seats = seatsResult.rows.map((s) => ({
      id: s.id,
      seat_code: s.seat_code,
      row_label: s.row_label,
      seat_number: s.seat_number,
      tier: s.tier,
      price: Number(s.price || 0),
      status: s.status,
      held_by_me: s.status === 'HELD' && Number(s.hold_user_id) === req.user.id,
      hold_id: s.status === 'HELD' && Number(s.hold_user_id) === req.user.id ? s.hold_id : null,
      hold_expires_at: s.status === 'HELD' ? s.hold_expires_at : null,
    }));

    return res.status(200).json({
      event: serializeEvent(eventRow),
      seats,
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
    const seatCountsRes = await pool.query(
      `SELECT
         COUNT(*)::INT AS total,
         COUNT(*) FILTER (WHERE status = 'AVAILABLE')::INT AS available,
         COUNT(*) FILTER (WHERE status = 'HELD')::INT AS held,
         COUNT(*) FILTER (WHERE status = 'BOOKED')::INT AS booked
       FROM event_seats
       WHERE event_id = $1`,
      [eventId]
    );
    const sc = seatCountsRes.rows[0];
    const seatMapAligned =
      sc.total === 0 ||
      (sc.total === ev.total_capacity &&
        sc.available === ev.available_seats &&
        sc.held === ev.active_holds &&
        sc.booked === ev.confirmed_bookings);

    return res.status(200).json({
      event_id: ev.id,
      title: ev.title,
      total_capacity: ev.total_capacity,
      available_seats: ev.available_seats,
      active_holds: ev.active_holds,
      confirmed_bookings: ev.confirmed_bookings,
      accounted_seats: ev.accounted_seats,
      drift: ev.drift,
      seat_map_aligned: seatMapAligned,
      reconciled: ev.reconciled && seatMapAligned,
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
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const city = typeof req.body?.city === 'string' ? req.body.city.trim() : '';
  const category = typeof req.body?.category === 'string' ? req.body.category.trim() : '';
  const venueRaw = typeof req.body?.venue === 'string' ? req.body.venue.trim() : '';
  const venue = venueRaw || 'Main Venue';
  const layoutType = normalizeLayoutType(req.body?.layout_type, category);
  const posterKey = inferPosterKey(req.body?.poster_key, category, layoutType);
  const imageUrlRaw = typeof req.body?.image_url === 'string' ? req.body.image_url.trim() : '';
  const imageUrl = imageUrlRaw || null;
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
  if (!layoutType) {
    return res.status(400).json({ error: 'layout_type must be CONCERT, BUS, or WORKSHOP.' });
  }
  if (imageUrl && !/^https?:\/\/.+/i.test(imageUrl)) {
    return res.status(400).json({ error: 'image_url must start with http:// or https://.' });
  }
  if (ticketPrice === null) {
    return res.status(400).json({ error: 'ticket_price must be a non-negative number.' });
  }
  if (!eventDateRaw || Number.isNaN(Date.parse(eventDateRaw))) {
    return res.status(400).json({ error: 'A valid event_date (ISO timestamp) is required.' });
  }
  if (!totalCapacity || totalCapacity > 2000) {
    return res.status(400).json({ error: 'total_capacity must be an integer between 1 and 2000.' });
  }

  const eventDate = new Date(eventDateRaw).toISOString();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `INSERT INTO events (
         title, description, city, category, venue, layout_type, poster_key, image_url,
         ticket_price, event_date, total_capacity, available_seats, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11, $12)
       RETURNING *`,
      [
        title,
        description || null,
        city,
        category,
        venue,
        layoutType,
        posterKey,
        imageUrl,
        ticketPrice,
        eventDate,
        totalCapacity,
        req.user.id,
      ]
    );

    const created = result.rows[0];
    await ensureEventSeats(client, created);
    await client.query('COMMIT');

    return res.status(201).json({
      event: serializeEvent({ ...created, active_holds: 0, confirmed_bookings: 0 }),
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
