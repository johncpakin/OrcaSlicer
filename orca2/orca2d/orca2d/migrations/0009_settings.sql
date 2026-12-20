-- Small facts the service keeps about itself, one row each (e.g. that the folders imported before watched folders
-- existed have been adopted as watched).
CREATE TABLE setting (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
