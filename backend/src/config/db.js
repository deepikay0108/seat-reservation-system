const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
require('dotenv').config();

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.warn('Warning: DATABASE_URL is not set. Database connections will fail until configured.');
}

function resolveSslConfig() {
  if (process.env.DATABASE_SSL === 'false') {
    return false;
  }
  if (process.env.DATABASE_SSL === 'true') {
    return { rejectUnauthorized: false };
  }
  if (
    connectionString &&
    (connectionString.includes('sslmode=require') ||
      connectionString.includes('render.com') ||
      connectionString.includes('neon.tech') ||
      connectionString.includes('supabase.co'))
  ) {
    return { rejectUnauthorized: false };
  }
  return false;
}

const pool = new Pool({
  connectionString,
  ssl: resolveSslConfig(),
  max: Number(process.env.DB_POOL_MAX) || 10,
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 15000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 10000,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err.message);
});

pool.on('connect', (client) => {
  if (!client._hasErrorHandler) {
    client._hasErrorHandler = true;
    client.on('error', (err) => {
      console.error('PostgreSQL client connection error:', err.message);
    });
  }
});

async function runMigrations() {
  const schemaPath = path.join(__dirname, '..', 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  const client = await pool.connect();
  try {
    await client.query(sql);
  } finally {
    client.release();
  }
}

module.exports = {
  pool,
  runMigrations,
};
