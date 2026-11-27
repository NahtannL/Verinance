-- Keep the product identity even if the original supplier lot is later removed.
ALTER TABLE inventory_losses ADD COLUMN product_id uuid;
UPDATE inventory_losses i SET product_id = l.product
FROM lots l WHERE l.id = i.lot AND l.owner = i.owner;

CREATE TABLE inventory_loss_restores (
  loss uuid NOT NULL REFERENCES inventory_losses(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (loss, request_id)
);

CREATE VIEW inventory_loss_balances AS
SELECT i.*, CASE WHEN i.undone_at IS NOT NULL THEN 0 ELSE
  i.quantity - COALESCE((SELECT SUM(r.quantity)::integer
    FROM inventory_loss_restores r WHERE r.loss = i.id), 0)
END AS outstanding
FROM inventory_losses i;
