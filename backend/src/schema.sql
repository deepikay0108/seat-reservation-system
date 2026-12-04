CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash TEXT,
  auth_provider VARCHAR(30) NOT NULL DEFAULT 'local',
  google_sub VARCHAR(255) UNIQUE,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  title VARCHAR(255) NOT NULL,
  description TEXT,
  city VARCHAR(120) NOT NULL,
  category VARCHAR(120) NOT NULL,
  venue VARCHAR(255) NOT NULL DEFAULT 'Main Venue',
  layout_type VARCHAR(30) NOT NULL DEFAULT 'CONCERT' CHECK (layout_type IN ('CONCERT', 'BUS', 'WORKSHOP')),
  poster_key VARCHAR(60) NOT NULL DEFAULT 'distributed-systems',
  image_url TEXT,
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
  seat_codes TEXT[] NOT NULL DEFAULT '{}',
  total_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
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
  seat_codes TEXT[] NOT NULL DEFAULT '{}',
  idempotency_key VARCHAR(255) UNIQUE NOT NULL,
  payment_method VARCHAR(40) NOT NULL DEFAULT 'UPI',
  payment_status VARCHAR(30) NOT NULL DEFAULT 'PAID',
  unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0,
  booking_ref VARCHAR(64),
  status VARCHAR(20) NOT NULL CHECK (status IN ('CONFIRMED', 'CANCELLED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS event_seats (
  id SERIAL PRIMARY KEY,
  event_id INT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  seat_code VARCHAR(20) NOT NULL,
  row_label VARCHAR(10) NOT NULL,
  seat_number INT NOT NULL,
  tier VARCHAR(30) NOT NULL DEFAULT 'STANDARD',
  price NUMERIC(10, 2) NOT NULL DEFAULT 0 CHECK (price >= 0),
  status VARCHAR(20) NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'HELD', 'BOOKED')),
  hold_id INT REFERENCES holds(id) ON DELETE SET NULL,
  booking_id INT REFERENCES bookings(id) ON DELETE SET NULL,
  UNIQUE (event_id, seat_code)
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
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS auth_provider VARCHAR(30) NOT NULL DEFAULT 'local';
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;

ALTER TABLE events ADD COLUMN IF NOT EXISTS venue VARCHAR(255) NOT NULL DEFAULT 'Main Venue';
ALTER TABLE events ADD COLUMN IF NOT EXISTS layout_type VARCHAR(30) NOT NULL DEFAULT 'CONCERT';
ALTER TABLE events ADD COLUMN IF NOT EXISTS poster_key VARCHAR(60) NOT NULL DEFAULT 'distributed-systems';
ALTER TABLE events ADD COLUMN IF NOT EXISTS image_url TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS ticket_price NUMERIC(10, 2) NOT NULL DEFAULT 0;

ALTER TABLE holds ADD COLUMN IF NOT EXISTS seat_codes TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE holds ADD COLUMN IF NOT EXISTS total_price NUMERIC(10, 2) NOT NULL DEFAULT 0;

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS seat_codes TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_method VARCHAR(40) NOT NULL DEFAULT 'UPI';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_status VARCHAR(30) NOT NULL DEFAULT 'PAID';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS unit_price NUMERIC(10, 2) NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS total_amount NUMERIC(10, 2) NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booking_ref VARCHAR(64);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub
  ON users (google_sub)
  WHERE google_sub IS NOT NULL;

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

CREATE INDEX IF NOT EXISTS idx_event_seats_event_status
  ON event_seats (event_id, status, id);

CREATE INDEX IF NOT EXISTS idx_event_seats_hold_id
  ON event_seats (hold_id)
  WHERE hold_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_event_seats_booking_id
  ON event_seats (booking_id)
  WHERE booking_id IS NOT NULL;
