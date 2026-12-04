const express = require('express');
const cors = require('cors');
require('dotenv').config();

const { pool, runMigrations } = require('./config/db');
const { startHoldExpirySweeper } = require('./services/holdExpiry');
const authRoutes = require('./routes/auth');
const eventsRoutes = require('./routes/events');
const holdsRoutes = require('./routes/holds');
const bookingsRoutes = require('./routes/bookings');

const app = express();

const corsOrigin = process.env.CORS_ORIGIN || '*';
const allowedOrigins =
  corsOrigin === '*'
    ? null
    : corsOrigin.split(',').map((o) => o.trim().replace(/\/+$/, ''));

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins === null) {
        return callback(null, true);
      }
      const normalized = origin.replace(/\/+$/, '');
      if (allowedOrigins.includes(normalized)) {
        return callback(null, true);
      }
      if (
        process.env.NODE_ENV !== 'production' &&
        /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalized)
      ) {
        return callback(null, true);
      }
      return callback(new Error(`CORS origin not allowed: ${origin}`));
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '1mb' }));

// Clean error response for malformed JSON payloads
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Malformed JSON in request body.' });
  }
  return next(err);
});

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.status(200).json({ status: 'ok', db: 'connected' });
  } catch (err) {
    return res.status(503).json({ status: 'error', db: 'disconnected' });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/events', eventsRoutes);
app.use('/api/holds', holdsRoutes);
app.use('/api', bookingsRoutes);

app.use('/api', (req, res) => {
  return res.status(404).json({ error: 'API endpoint not found.' });
});

app.use((err, req, res, next) => {
  console.error('Unhandled server error:', err);
  return res.status(500).json({ error: 'Internal server error.' });
});

const PORT = Number(process.env.PORT) || 5000;

async function startServer() {
  await runMigrations();
  console.log('Database schema migrated successfully.');

  startHoldExpirySweeper(10000);

  return app.listen(PORT, () => {
    console.log(`Server listening on port ${PORT}`);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

module.exports = { app, startServer };
