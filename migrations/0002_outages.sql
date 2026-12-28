CREATE TABLE outages (
  id INTEGER PRIMARY KEY,
  monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
  detected_at INTEGER NOT NULL,
  failure_status INTEGER,
  recovered_at INTEGER CHECK (recovered_at >= detected_at),
  already_down INTEGER NOT NULL DEFAULT 0
);

CREATE UNIQUE INDEX one_open_outage ON outages(monitor_id)
WHERE recovered_at IS NULL;

CREATE INDEX monitor_history ON outages(monitor_id, detected_at DESC);

-- The previous schema retained only the latest failed check.
INSERT INTO outages (monitor_id, detected_at, failure_status, already_down)
SELECT id, checked_at, status, 1 FROM monitors
WHERE up = 0 AND checked_at IS NOT NULL;

CREATE TRIGGER outage_detected AFTER UPDATE OF up ON monitors
WHEN NEW.up = 0 AND OLD.up IS NOT 0
BEGIN
  INSERT INTO outages (monitor_id, detected_at, failure_status)
  VALUES (NEW.id, NEW.checked_at, NEW.status);
END;

CREATE TRIGGER outage_recovered AFTER UPDATE OF up ON monitors
WHEN NEW.up = 1 AND OLD.up = 0
BEGIN
  UPDATE outages SET recovered_at = NEW.checked_at
  WHERE monitor_id = NEW.id AND recovered_at IS NULL;
END;
