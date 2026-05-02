-- Run after schema.sql (users). Optional: wipe navigation tables when re-importing.
-- psql "$DATABASE_URL" -f schema_navigation.sql

CREATE TABLE IF NOT EXISTS mosque (
  mosqueid INTEGER PRIMARY KEY,
  city TEXT NOT NULL,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS location (
  locationid INTEGER PRIMARY KEY,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  status TEXT NOT NULL DEFAULT 'available',
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  floor INTEGER NOT NULL DEFAULT 1,
  mosqueid INTEGER NOT NULL REFERENCES mosque (mosqueid) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS route (
  routeid INTEGER PRIMARY KEY,
  startlocationid INTEGER NOT NULL REFERENCES location (locationid) ON DELETE CASCADE,
  endlocationid INTEGER NOT NULL REFERENCES location (locationid) ON DELETE CASCADE,
  distance DOUBLE PRECISION NOT NULL,
  reverse_cost DOUBLE PRECISION NOT NULL,
  mosqueid INTEGER NOT NULL REFERENCES mosque (mosqueid) ON DELETE CASCADE,
  floor INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_location_mosque ON location (mosqueid);
CREATE INDEX IF NOT EXISTS idx_location_type ON location (mosqueid, type);
CREATE INDEX IF NOT EXISTS idx_route_mosque ON route (mosqueid);
CREATE INDEX IF NOT EXISTS idx_route_start ON route (startlocationid);
CREATE INDEX IF NOT EXISTS idx_route_end ON route (endlocationid);

CREATE TABLE IF NOT EXISTS announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  author_id UUID REFERENCES users (id) ON DELETE SET NULL
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE;
