-- Run after schema.sql + schema_navigation.sql (needs users + location).
-- psql "$DATABASE_URL" -f schema_favorites.sql

CREATE TABLE IF NOT EXISTS user_favorite (
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  location_id INTEGER NOT NULL REFERENCES location (locationid) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, location_id)
);

CREATE INDEX IF NOT EXISTS idx_user_favorite_user ON user_favorite (user_id);
