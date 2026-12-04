const VALID_LAYOUTS = new Set(['CONCERT', 'BUS', 'WORKSHOP']);

function normalizeLayoutType(rawLayout, category = '') {
  if (typeof rawLayout === 'string' && rawLayout.trim()) {
    const upper = rawLayout.trim().toUpperCase();
    if (VALID_LAYOUTS.has(upper)) {
      return upper;
    }
    return null;
  }

  const cat = String(category || '').toLowerCase();
  if (cat.includes('bus') || cat.includes('travel')) return 'BUS';
  if (cat.includes('workshop') || cat.includes('tech') || cat.includes('arts')) return 'WORKSHOP';
  return 'CONCERT';
}

function roundPrice(val) {
  return Number(Math.max(0, val).toFixed(2));
}

function rowIndexToAlpha(index) {
  let n = index;
  let label = '';
  do {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return label;
}

/**
 * Generates exact `totalCapacity` seats tailored to the event layout_type.
 */
function buildSeatSpecs(layoutType, totalCapacity, basePrice) {
  const base = Number(basePrice || 0);
  const seats = [];

  if (layoutType === 'BUS') {
    const seatsPerRow = 4; // 1A, 1B | aisle | 1C, 1D
    for (let i = 0; i < totalCapacity; i += 1) {
      const rowNum = Math.floor(i / seatsPerRow) + 1;
      const pos = i % seatsPerRow;
      const colLetter = String.fromCharCode(65 + pos);
      const isWindow = pos === 0 || pos === 3;
      const tier = isWindow ? 'WINDOW' : 'AISLE';
      const price = base === 0 ? 0 : isWindow ? roundPrice(base * 1.15) : roundPrice(base);

      seats.push({
        seat_code: `${rowNum}${colLetter}`,
        row_label: `R${rowNum}`,
        seat_number: pos + 1,
        tier,
        price,
      });
    }
    return seats;
  }

  if (layoutType === 'WORKSHOP') {
    const seatsPerPod = 6; // Table pods T1-1..T1-6
    const totalPods = Math.ceil(totalCapacity / seatsPerPod);
    const frontPods = Math.max(1, Math.ceil(totalPods * 0.25));

    for (let i = 0; i < totalCapacity; i += 1) {
      const podNum = Math.floor(i / seatsPerPod) + 1;
      const seatInPod = (i % seatsPerPod) + 1;
      const isFront = podNum <= frontPods && totalPods > 1;
      const tier = isFront ? 'FRONT_POD' : 'STANDARD';
      const price = base === 0 ? 0 : isFront ? roundPrice(base * 1.25) : roundPrice(base);

      seats.push({
        seat_code: `T${podNum}-${seatInPod}`,
        row_label: `T${podNum}`,
        seat_number: seatInPod,
        tier,
        price,
      });
    }
    return seats;
  }

  // Default: CONCERT / Auditorium rows
  const seatsPerRow = totalCapacity <= 24 ? 6 : totalCapacity <= 60 ? 8 : 10;
  const totalRows = Math.ceil(totalCapacity / seatsPerRow);
  const vipRows = totalRows >= 4 ? 1 : 0;
  const premiumRows = totalRows >= 3 ? Math.ceil(totalRows * 0.4) : 0;

  for (let i = 0; i < totalCapacity; i += 1) {
    const rowIdx = Math.floor(i / seatsPerRow);
    const seatNum = (i % seatsPerRow) + 1;
    const rowLabel = rowIndexToAlpha(rowIdx);

    let tier = 'STANDARD';
    let price = roundPrice(base);
    if (rowIdx < vipRows) {
      tier = 'VIP';
      price = base === 0 ? 0 : roundPrice(base * 1.5);
    } else if (rowIdx < vipRows + premiumRows) {
      tier = 'PREMIUM';
      price = base === 0 ? 0 : roundPrice(base * 1.2);
    }

    seats.push({
      seat_code: `${rowLabel}${seatNum}`,
      row_label: rowLabel,
      seat_number: seatNum,
      tier,
      price,
    });
  }

  return seats;
}

/**
 * Inserts seat rows for an event inside the given client transaction.
 * If seats already exist for the event, does nothing.
 */
async function ensureEventSeats(client, event) {
  const existing = await client.query(
    'SELECT COUNT(*)::INT AS cnt FROM event_seats WHERE event_id = $1',
    [event.id]
  );
  if (existing.rows[0].cnt > 0) {
    return;
  }

  const layout = normalizeLayoutType(event.layout_type, event.category) || 'CONCERT';
  const specs = buildSeatSpecs(layout, Number(event.total_capacity), Number(event.ticket_price || 0));

  if (specs.length === 0) return;

  // Bulk insert all seat definitions
  const seatCodes = specs.map((s) => s.seat_code);
  const rowLabels = specs.map((s) => s.row_label);
  const seatNumbers = specs.map((s) => s.seat_number);
  const tiers = specs.map((s) => s.tier);
  const prices = specs.map((s) => s.price);

  await client.query(
    `INSERT INTO event_seats (event_id, seat_code, row_label, seat_number, tier, price, status)
     SELECT $1, u.seat_code, u.row_label, u.seat_number, u.tier, u.price, 'AVAILABLE'
     FROM UNNEST($2::text[], $3::text[], $4::int[], $5::text[], $6::numeric[])
       AS u(seat_code, row_label, seat_number, tier, price)
     ON CONFLICT (event_id, seat_code) DO NOTHING`,
    [event.id, seatCodes, rowLabels, seatNumbers, tiers, prices]
  );

  // Backfill legacy active holds or confirmed bookings created before event_seats existed
  const bookingsRes = await client.query(
    `SELECT id, seats_count FROM bookings WHERE event_id = $1 AND status = 'CONFIRMED' ORDER BY id ASC`,
    [event.id]
  );
  for (const b of bookingsRes.rows) {
    await client.query(
      `WITH picked AS (
         SELECT id, seat_code FROM event_seats
         WHERE event_id = $1 AND status = 'AVAILABLE'
         ORDER BY id ASC LIMIT $2
       ),
       upd_seats AS (
         UPDATE event_seats es SET status = 'BOOKED', booking_id = $3
         FROM picked p WHERE es.id = p.id
         RETURNING p.seat_code
       )
       UPDATE bookings SET seat_codes = ARRAY(SELECT seat_code FROM upd_seats)
       WHERE id = $3 AND cardinality(seat_codes) = 0`,
      [event.id, b.seats_count, b.id]
    );
  }

  const holdsRes = await client.query(
    `SELECT id, seats_count FROM holds WHERE event_id = $1 AND status = 'ACTIVE' ORDER BY id ASC`,
    [event.id]
  );
  for (const h of holdsRes.rows) {
    await client.query(
      `WITH picked AS (
         SELECT id, seat_code FROM event_seats
         WHERE event_id = $1 AND status = 'AVAILABLE'
         ORDER BY id ASC LIMIT $2
       ),
       upd_seats AS (
         UPDATE event_seats es SET status = 'HELD', hold_id = $3
         FROM picked p WHERE es.id = p.id
         RETURNING p.seat_code
       )
       UPDATE holds SET seat_codes = ARRAY(SELECT seat_code FROM upd_seats)
       WHERE id = $3 AND cardinality(seat_codes) = 0`,
      [event.id, h.seats_count, h.id]
    );
  }
}

module.exports = {
  VALID_LAYOUTS,
  normalizeLayoutType,
  buildSeatSpecs,
  ensureEventSeats,
};
