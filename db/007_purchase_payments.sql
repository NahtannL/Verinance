ALTER TABLE purchases
  ADD COLUMN tax bigint NOT NULL DEFAULT 0 CHECK (tax >= 0),
  ADD COLUMN gift_card bigint NOT NULL DEFAULT 0 CHECK (gift_card >= 0);
