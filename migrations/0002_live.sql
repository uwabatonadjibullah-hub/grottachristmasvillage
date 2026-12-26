-- Files in the folder that are not photos, so they are not read again on every visit.
ALTER TABLE galleries ADD COLUMN skipped TEXT NOT NULL DEFAULT '[]';
