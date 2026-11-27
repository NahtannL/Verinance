ALTER TABLE purchases ALTER COLUMN card DROP NOT NULL,
  ADD COLUMN former_card uuid, ADD COLUMN former_card_name text;
UPDATE purchases SET cashback=round(total::numeric*rate/10000) WHERE status='Ordered';

ALTER TABLE finances ADD COLUMN payout_override bigint,
  ADD COLUMN completed_on date, ADD COLUMN purchaser_snapshot text;
UPDATE finances f SET purchaser_snapshot=c.name FROM customers c WHERE c.id=f.payout_customer;

ALTER TABLE sales ADD COLUMN legacy_payment text;
UPDATE sales SET legacy_payment=payment, payment='Pending' WHERE payment<>'Pending';
ALTER TABLE sales ADD CHECK(payment IN ('Paid','Pending'));

CREATE TABLE payout_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL, payout uuid NOT NULL,
  reference text NOT NULL, deduction bigint NOT NULL CHECK(deduction>=0),
  FOREIGN KEY(owner,payout) REFERENCES finances(owner,id) ON DELETE CASCADE
);
CREATE INDEX payout_adjustments_owner ON payout_adjustments(owner,payout);
CREATE INDEX payout_orders_sale ON payout_orders(owner,sale);
