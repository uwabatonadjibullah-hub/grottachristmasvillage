CREATE TABLE galleries (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  source TEXT NOT NULL,
  link TEXT NOT NULL,
  folder TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0,
  access TEXT NOT NULL DEFAULT 'public',
  pin TEXT,
  downloads INTEGER NOT NULL DEFAULT 1,
  cover TEXT,
  photo_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  synced_at INTEGER NOT NULL
);
-- One row per page. Photos are a JSON list so a view reads a handful of rows, not thousands.
CREATE TABLE pages (
  gallery_id TEXT NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  folder TEXT NOT NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  position INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  photos TEXT NOT NULL,
  PRIMARY KEY (gallery_id, folder)
);
CREATE TABLE visitors (
  id TEXT PRIMARY KEY,
  gallery_id TEXT NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE favourites (
  visitor_id TEXT NOT NULL REFERENCES visitors(id) ON DELETE CASCADE,
  photo TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (visitor_id, photo)
);
CREATE INDEX visitors_gallery ON visitors(gallery_id);
CREATE TABLE attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset INTEGER NOT NULL);
