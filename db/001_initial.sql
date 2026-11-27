CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile bytea NOT NULL,
  email_key bytea NOT NULL UNIQUE,
  username_key bytea NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  digest bytea PRIMARY KEY,
  owner uuid NOT NULL REFERENCES accounts ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE login_attempts (key bytea PRIMARY KEY, attempts integer NOT NULL, since timestamptz NOT NULL);
CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL REFERENCES accounts,
  name text NOT NULL, upc text NOT NULL, price bigint NOT NULL CHECK(price >= 0),
  UNIQUE(owner, upc), UNIQUE(owner, id)
);
CREATE TABLE prices (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, owner uuid NOT NULL, product uuid NOT NULL,
  price bigint NOT NULL CHECK(price >= 0), recorded timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(owner, product) REFERENCES products(owner, id)
);
CREATE TABLE finances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL REFERENCES accounts,
  kind text NOT NULL CHECK(kind IN ('bank','card','payout')), name text NOT NULL, balance bigint NOT NULL,
  UNIQUE(owner, id)
);
CREATE TABLE suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL REFERENCES accounts,
  name text NOT NULL, website text NOT NULL, category text NOT NULL, UNIQUE(owner, id)
);
CREATE TABLE rewards (
  owner uuid NOT NULL, supplier uuid NOT NULL, card uuid NOT NULL, rate integer NOT NULL CHECK(rate BETWEEN 0 AND 10000),
  PRIMARY KEY(owner, supplier, card),
  FOREIGN KEY(owner, supplier) REFERENCES suppliers(owner,id),
  FOREIGN KEY(owner, card) REFERENCES finances(owner,id)
);
CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL REFERENCES accounts,
  name text NOT NULL, website text NOT NULL, UNIQUE(owner, id)
);
CREATE TABLE purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL, supplier uuid NOT NULL, card uuid NOT NULL,
  reference text NOT NULL, day date NOT NULL, total bigint NOT NULL, rate integer NOT NULL, cashback bigint NOT NULL,
  request_id uuid NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(owner, id), UNIQUE(owner, supplier, reference), UNIQUE(owner, request_id),
  FOREIGN KEY(owner, supplier) REFERENCES suppliers(owner,id), FOREIGN KEY(owner, card) REFERENCES finances(owner,id)
);
CREATE TABLE invoices (
  owner uuid NOT NULL, purchase uuid PRIMARY KEY, filename text NOT NULL, mime text NOT NULL, content bytea NOT NULL,
  FOREIGN KEY(owner, purchase) REFERENCES purchases(owner,id)
);
CREATE TABLE lots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, owner uuid NOT NULL, product uuid NOT NULL, purchase uuid NOT NULL,
  quantity integer NOT NULL CHECK(quantity > 0), remaining integer NOT NULL CHECK(remaining BETWEEN 0 AND quantity),
  cost bigint NOT NULL CHECK(cost >= 0), UNIQUE(owner, id),
  FOREIGN KEY(owner, product) REFERENCES products(owner,id), FOREIGN KEY(owner, purchase) REFERENCES purchases(owner,id)
);
CREATE INDEX lots_stock ON lots(owner,product,cost) WHERE remaining > 0;
CREATE TABLE sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner uuid NOT NULL, customer uuid NOT NULL,
  sequence bigint GENERATED ALWAYS AS IDENTITY, day date NOT NULL, payment text NOT NULL CHECK(payment IN ('Paid','Pending','Partial')),
  total bigint NOT NULL, cost bigint NOT NULL, request_id uuid NOT NULL, created timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(owner,id), UNIQUE(owner,request_id), FOREIGN KEY(owner,customer) REFERENCES customers(owner,id)
);
CREATE TABLE sale_lines (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, owner uuid NOT NULL, sale uuid NOT NULL, product uuid NOT NULL,
  quantity integer NOT NULL CHECK(quantity > 0), price bigint NOT NULL CHECK(price >= 0), cost bigint NOT NULL CHECK(cost >= 0),
  UNIQUE(owner,id), FOREIGN KEY(owner,sale) REFERENCES sales(owner,id), FOREIGN KEY(owner,product) REFERENCES products(owner,id)
);
CREATE TABLE allocations (
  owner uuid NOT NULL, line bigint NOT NULL, lot bigint NOT NULL, quantity integer NOT NULL CHECK(quantity > 0),
  unit_cost bigint NOT NULL CHECK(unit_cost >= 0), PRIMARY KEY(line,lot),
  FOREIGN KEY(owner,line) REFERENCES sale_lines(owner,id), FOREIGN KEY(owner,lot) REFERENCES lots(owner,id)
);
CREATE INDEX purchases_by_date ON purchases(owner,day);
CREATE INDEX sales_by_date ON sales(owner,day);
