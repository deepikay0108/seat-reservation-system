const { pool } = require('../config/db');

const RELEASE_EXPIRED_HOLDS_SQL = `
  WITH expired AS (
    SELECT id, event_id, seats_count
    FROM holds
    WHERE status = 'ACTIVE' AND expires_at <= NOW()
    ORDER BY id
    FOR UPDATE SKIP LOCKED
  ),
  updated_holds AS (
    UPDATE holds h
    SET status = 'EXPIRED'
    FROM expired e
    WHERE h.id = e.id
    RETURNING e.id, e.event_id, e.seats_count
  ),
  released_seats AS (
    UPDATE event_seats es
    SET status = 'AVAILABLE',
        hold_id = NULL
    FROM updated_holds uh
    WHERE es.hold_id = uh.id AND es.status = 'HELD'
    RETURNING es.id
  ),
  aggregated AS (
    SELECT event_id, SUM(seats_count)::INT AS released_seats
    FROM updated_holds
    GROUP BY event_id
  )
  UPDATE events ev
  SET available_seats = ev.available_seats + agg.released_seats
  FROM aggregated agg
  WHERE ev.id = agg.event_id
  RETURNING ev.id AS event_id, agg.released_seats;
`;

/**
 * Releases all active holds whose expires_at <= NOW(), resets their held
 * event_seats back to AVAILABLE, and restores seats to events.available_seats
 * atomically in a single PostgreSQL statement/transaction.
 */
async function releaseExpiredHolds(externalClient = null) {
  if (externalClient) {
    const result = await externalClient.query(RELEASE_EXPIRED_HOLDS_SQL);
    return result.rows;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(RELEASE_EXPIRED_HOLDS_SQL);
    await client.query('COMMIT');
    return result.rows;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}

let sweeperTimer = null;

function startHoldExpirySweeper(intervalMs = 10000) {
  if (sweeperTimer) {
    return sweeperTimer;
  }
  sweeperTimer = setInterval(async () => {
    try {
      const released = await releaseExpiredHolds();
      if (released.length > 0) {
        const total = released.reduce((sum, row) => sum + Number(row.released_seats), 0);
        console.log(`[holdExpiry] Released ${total} expired seat(s) across ${released.length} event(s).`);
      }
    } catch (err) {
      console.error('[holdExpiry] Background sweep failed:', err.message);
    }
  }, intervalMs);

  if (typeof sweeperTimer.unref === 'function') {
    sweeperTimer.unref();
  }
  return sweeperTimer;
}

function stopHoldExpirySweeper() {
  if (sweeperTimer) {
    clearInterval(sweeperTimer);
    sweeperTimer = null;
  }
}

module.exports = {
  releaseExpiredHolds,
  startHoldExpirySweeper,
  stopHoldExpirySweeper,
};
