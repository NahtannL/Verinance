-- Existing purchases have already supplied inventory and earned cashback.
ALTER TABLE purchases ADD COLUMN status text NOT NULL DEFAULT 'Received'
  CHECK (status IN ('Ordered', 'Received'));
ALTER TABLE purchases ALTER COLUMN status SET DEFAULT 'Ordered';
ALTER TABLE sales ALTER COLUMN payment SET DEFAULT 'Pending';

ALTER TABLE purchases ADD COLUMN version integer NOT NULL DEFAULT 1, ADD COLUMN last_edit uuid;
ALTER TABLE sales ADD COLUMN version integer NOT NULL DEFAULT 1, ADD COLUMN last_edit uuid;
