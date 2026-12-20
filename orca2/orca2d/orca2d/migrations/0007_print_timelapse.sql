-- Orca v2: the printer's timelapse video of a print (file name in Moonraker's 'camera' root), found by the
-- journal's printer sync. NULL = none found (yet). Served through /api/v1/prints/{id}/timelapse.
ALTER TABLE print ADD COLUMN timelapse_file TEXT;
