-- First visit only: the welcome screen is per person, not per browser, so a
-- second device does not repeat it.
ALTER TABLE users ADD COLUMN seen_intro INTEGER NOT NULL DEFAULT 0;
