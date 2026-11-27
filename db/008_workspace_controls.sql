ALTER TABLE purchases ADD COLUMN cashback_mode text, ADD COLUMN cashback_value bigint,
  ADD CHECK ((cashback_mode IS NULL AND cashback_value IS NULL) OR
    (cashback_mode IS NOT NULL AND cashback_value IS NOT NULL AND
    ((cashback_mode='rate' AND cashback_value BETWEEN 0 AND 10000) OR
     (cashback_mode='amount' AND cashback_value >= 0))));
ALTER TABLE finances ADD COLUMN payout_bank uuid REFERENCES finances(id) ON DELETE SET NULL,
  ADD COLUMN payout_bank_name text;
CREATE TABLE inventory_losses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL REFERENCES accounts,
  request_id uuid NOT NULL, lot bigint REFERENCES lots(id) ON DELETE SET NULL,
  product_name text NOT NULL, upc text NOT NULL, reference text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0), unit_cost bigint NOT NULL CHECK (unit_cost >= 0),
  day date NOT NULL, note text NOT NULL, UNIQUE(owner,request_id)
);
CREATE INDEX inventory_losses_lot ON inventory_losses(lot);
