ALTER TABLE finances
  ADD COLUMN default_rate integer NOT NULL DEFAULT 0 CHECK (default_rate BETWEEN 0 AND 10000),
  ADD COLUMN threshold_cents bigint CHECK (threshold_cents >= 0),
  ADD COLUMN threshold_rate integer CHECK (threshold_rate BETWEEN 0 AND 10000),
  ADD CHECK ((threshold_cents IS NULL) = (threshold_rate IS NULL)),
  ADD CHECK (kind = 'card' OR (default_rate = 0 AND threshold_cents IS NULL));
