-- Retired category values can remain in existing databases. New suppliers omit them.
ALTER TABLE suppliers ALTER COLUMN category DROP NOT NULL;

ALTER TABLE finances
  ADD COLUMN payout_customer uuid,
  ADD CHECK (payout_customer IS NULL OR kind = 'payout'),
  ADD FOREIGN KEY (owner, payout_customer) REFERENCES customers(owner, id),
  ADD UNIQUE (owner, id, payout_customer);
ALTER TABLE sales ADD UNIQUE (owner, id, customer);

CREATE TABLE payout_orders (
  owner uuid NOT NULL, payout uuid NOT NULL, customer uuid NOT NULL, sale uuid NOT NULL,
  PRIMARY KEY (payout, sale),
  FOREIGN KEY (owner, payout, customer) REFERENCES finances(owner, id, payout_customer),
  FOREIGN KEY (owner, sale, customer) REFERENCES sales(owner, id, customer)
);
