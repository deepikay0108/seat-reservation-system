CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  city VARCHAR(120) NOT NULL,
  category VARCHAR(120) NOT NULL,
  venue VARCHAR(255) NOT NULL DEFAULT 'Main Venue',
  ticket_price NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (ticket_price >= 0),
  event_date TIMESTAMPTZ NOT NULL,
  total_capacity INT NOT NULL CHECK (total_capacity > 0),
  available_seats INT NOT NULL CHECK (available_seats >= 0 AND available_seats <= total_capacity),
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS holds (
  id SERIAL PRIMARY KEY,
  event_id INT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seats_count INT NOT NULL CHECK (seats_count > 0),
  status VARCHAR(20) NOT NULL CHECK (status IN ('ACTIVE', 'CONFIRMED', 'EXPIRED', 'CANCELLED')),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bookings (
  id SERIAL PRIMARY KEY,
  hold_id INT UNIQUE NOT NULL REFERENCES holds(id) ON DELETE CASCADE,
  event_id INT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seats_count INT NOT NULL CHECK (seats_count > 0),
  idempotency_key VARCHAR(255) UNIQUE NOT NULL,
  payment_method VARCHAR(40) NOT NULL DEFAULT 'UPI',
  payment_status VARCHAR(30) NOT NULL DEFAULT 'PAID',
  unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  booking_ref VARCHAR(64),
  status VARCHAR(20) NOT NULL CHECK (status IN ('CONFIRMED', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_records (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope VARCHAR(64) NOT NULL,
  idempotency_key VARCHAR(255) NOT NULL,
  status_code INT NOT NULL,
  response_body JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, scope, idempotency_key)
);

-- Additive idempotent migrations for existing databases
ALTER TABLE events ADD COLUMN IF NOT EXISTS venue VARCHAR(255) NOT NULL DEFAULT 'Main Venue';
ALTER TABLE events ADD COLUMN IF NOT EXISTS ticket_price NUMERIC(10, 2) NOT NULL DEFAULT 0;

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_method VARCHAR(40) NOT NULL DEFAULT 'UPI';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_status VARCHAR(30) NOT NULL DEFAULT 'PAID';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booking_ref VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_holds_active_expires
  ON holds (status, expires_at)
  WHERE status = 'ACTIVE';

CREATE INDEX IF NOT EXISTS idx_holds_event_status
  ON holds (event_id, status);

CREATE INDEX IF NOT EXISTS idx_holds_user_id
  ON holds (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bookings_event_status
  ON bookings (event_id, status);

CREATE INDEX IF NOT EXISTS idx_bookings_user_id
  ON bookings (user_id, created_at DESC);
