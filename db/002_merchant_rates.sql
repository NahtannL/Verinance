CREATE TABLE category_rewards (
  owner uuid NOT NULL, category text NOT NULL, card uuid NOT NULL,
  rate integer NOT NULL CHECK(rate BETWEEN 0 AND 10000),
  PRIMARY KEY(owner,category,card),
  FOREIGN KEY(owner,card) REFERENCES finances(owner,id)
);
