-- The RFID/NFC chip serial of a spool (U1: filament_detect.info[n].CARD_UID), which tells two spools of the same
-- product apart. A spool may carry more than one tag; a tag belongs to one spool.
CREATE TABLE spool_tag (
    uid        TEXT PRIMARY KEY,             -- chip serial, upper-case hex
    spool_id   INTEGER NOT NULL REFERENCES spool(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);
CREATE INDEX spool_tag_spool ON spool_tag(spool_id);
ALTER TABLE toolhead_state ADD COLUMN tag_uid TEXT;   -- the tag the toolhead reports now, NULL without one
ALTER TABLE toolhead_state ADD COLUMN tag_weight_g REAL;   -- net weight written on that tag, NULL when unknown
-- 0: the spool was started by itself when its tag was first read, and nobody has said yet whether it was new
ALTER TABLE spool ADD COLUMN confirmed INTEGER NOT NULL DEFAULT 1;
