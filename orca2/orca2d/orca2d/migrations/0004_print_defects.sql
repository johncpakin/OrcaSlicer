-- Orca v2: what went wrong with a print (the defect chips ticked next to a Fail or Partial verdict),
-- stored as a JSON list of defect codes so a verdict survives a restart with its reasons.
ALTER TABLE print ADD COLUMN defects_json TEXT;
