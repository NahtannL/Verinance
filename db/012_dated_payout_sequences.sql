ALTER TABLE finances ADD COLUMN payout_expected_on date, ADD COLUMN payout_number bigint;

-- The latest linked order is the only recorded date for a historical pending payout.
UPDATE finances f SET payout_expected_on = orders.latest
FROM (
  SELECT po.owner, po.payout, max(s.day) AS latest
  FROM payout_orders po JOIN sales s ON (s.owner,s.id) = (po.owner,po.sale)
  GROUP BY po.owner, po.payout
) orders
WHERE (f.owner,f.id) = (orders.owner,orders.payout) AND f.completed_on IS NULL;

-- Seed the same-day tie order from the old names before replacing them.
WITH previous AS (
  SELECT id, row_number() OVER (
    ORDER BY substring(lower(name) FROM 'payout[[:space:]]*#?[[:space:]]*([0-9]+)[[:space:]]*$')::numeric NULLS LAST, id
  ) AS position
  FROM finances WHERE kind = 'payout'
)
UPDATE finances f SET payout_number = previous.position FROM previous WHERE f.id = previous.id;

CREATE FUNCTION renumber_payouts(workspace_id uuid, customer_id uuid, historical_name text, arriving_id uuid DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
  WITH ranked AS (
    SELECT f.id, coalesce(c.name, f.purchaser_snapshot) AS purchaser,
      f.completed_on IS NULL AS pending,
      CASE WHEN coalesce(f.completed_on, f.payout_expected_on) IS NOT NULL THEN
        row_number() OVER (
          PARTITION BY (f.completed_on IS NULL)
          ORDER BY coalesce(f.completed_on, f.payout_expected_on) NULLS LAST,
            (f.id IS NOT DISTINCT FROM arriving_id), f.payout_number NULLS LAST, f.id
        )
      END AS position
    FROM finances f LEFT JOIN customers c ON (c.owner,c.id) = (f.owner,f.payout_customer)
    WHERE f.owner = workspace_id AND f.kind = 'payout'
      AND f.payout_customer IS NOT DISTINCT FROM customer_id
      AND (customer_id IS NOT NULL OR f.purchaser_snapshot IS NOT DISTINCT FROM historical_name)
  ), names AS (
    SELECT id, position, purchaser || CASE WHEN pending THEN ' Pending Payout' ELSE ' Payout' END
      || coalesce(' ' || position, '') AS label FROM ranked
  )
  UPDATE finances f SET name = coalesce(names.label, f.name), payout_number = names.position
  FROM names WHERE f.id = names.id AND (f.name, f.payout_number)
    IS DISTINCT FROM (coalesce(names.label, f.name), names.position);
$$;

SELECT renumber_payouts(owner, payout_customer, historical_name)
FROM (
  SELECT DISTINCT owner, payout_customer,
    CASE WHEN payout_customer IS NULL THEN purchaser_snapshot END AS historical_name
  FROM finances WHERE kind = 'payout'
) groups;

-- Normal application writes already hold the workspace lock. Refresh both groups on a
-- move, and append arrivals after existing same-day payouts. Editing an amount keeps its place.
CREATE FUNCTION refresh_payout_sequence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  arriving uuid;
  default_expected date;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.kind = 'payout' THEN
      PERFORM renumber_payouts(OLD.owner, OLD.payout_customer, OLD.purchaser_snapshot);
    END IF;
    RETURN NULL;
  END IF;
  IF NEW.kind <> 'payout' THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN
    arriving := NEW.id;
    default_expected := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  ELSE
    default_expected := OLD.completed_on;
    IF OLD.payout_customer IS DISTINCT FROM NEW.payout_customer
      OR (OLD.payout_customer IS NULL AND OLD.purchaser_snapshot IS DISTINCT FROM NEW.purchaser_snapshot) THEN
      PERFORM renumber_payouts(OLD.owner, OLD.payout_customer, OLD.purchaser_snapshot);
      IF NEW.payout_customer IS NOT NULL THEN arriving := NEW.id; END IF;
    END IF;
    IF (OLD.completed_on IS NULL, coalesce(OLD.completed_on, OLD.payout_expected_on))
      IS DISTINCT FROM (NEW.completed_on IS NULL, coalesce(NEW.completed_on, NEW.payout_expected_on)) THEN
      arriving := NEW.id;
    END IF;
  END IF;
  IF NEW.completed_on IS NULL AND NEW.payout_expected_on IS NULL AND default_expected IS NOT NULL THEN
    -- Clients predating expected dates can still create or reopen a dated payout.
    -- The resulting date update runs this trigger and places it into the pending list.
    UPDATE finances SET payout_expected_on = default_expected WHERE id = NEW.id;
  ELSE
    PERFORM renumber_payouts(NEW.owner, NEW.payout_customer, NEW.purchaser_snapshot, arriving);
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER payout_sequence_changed
AFTER INSERT OR DELETE OR UPDATE OF payout_customer, purchaser_snapshot, payout_expected_on, completed_on ON finances
FOR EACH ROW EXECUTE FUNCTION refresh_payout_sequence();
