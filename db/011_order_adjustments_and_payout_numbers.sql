ALTER TABLE purchases ADD COLUMN adjustments jsonb NOT NULL DEFAULT '[]'
  CHECK (jsonb_typeof(adjustments) = 'array');
ALTER TABLE sales ADD COLUMN adjustments jsonb NOT NULL DEFAULT '[]'
  CHECK (jsonb_typeof(adjustments) = 'array');

ALTER TABLE customers ADD COLUMN last_payout_number numeric NOT NULL DEFAULT 0;
UPDATE customers c SET last_payout_number = history.last_number
FROM (
  SELECT payout_customer,
    greatest(count(*), max(substring(lower(name) FROM 'payout[[:space:]]*#?[[:space:]]*([0-9]+)[[:space:]]*$')::numeric)) AS last_number
  FROM finances WHERE kind = 'payout' AND payout_customer IS NOT NULL
  GROUP BY payout_customer
) history WHERE c.id = history.payout_customer;

ALTER TABLE finances ADD COLUMN payout_request uuid;
CREATE UNIQUE INDEX finances_payout_request ON finances(owner, payout_request)
  WHERE payout_request IS NOT NULL;
