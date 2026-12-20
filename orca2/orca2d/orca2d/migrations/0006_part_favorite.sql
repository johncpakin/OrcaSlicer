-- Orca v2: a part the user starred in the Library (Favorites smart view, star on each card).
ALTER TABLE part ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0;
