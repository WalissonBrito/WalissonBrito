import pg from 'pg';

const { Pool } = pg;

export const STORE_ID = 'store';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
});

export const q = (sql, params = []) => pool.query(sql, params);

export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'Doces e Salgados',
  tax_rate NUMERIC NOT NULL DEFAULT 0,
  stock_enabled BOOLEAN NOT NULL DEFAULT true,
  version BIGINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','gestor','staff')),
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS suppliers (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  contact TEXT,
  phone TEXT,
  email TEXT,
  notes TEXT
);

CREATE TABLE IF NOT EXISTS ingredients (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT,
  base_unit TEXT NOT NULL DEFAULT 'g',
  purchase_qty NUMERIC NOT NULL DEFAULT 0,
  purchase_unit TEXT NOT NULL DEFAULT 'g',
  purchase_price NUMERIC NOT NULL DEFAULT 0,
  supplier_id TEXT,
  supplier TEXT,
  stock_qty NUMERIC NOT NULL DEFAULT 0,
  min_stock NUMERIC NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ingredient_prices (
  id TEXT PRIMARY KEY,
  ingredient_id TEXT NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  price NUMERIC NOT NULL,
  purchase_qty NUMERIC,
  purchase_unit TEXT,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  changed_by TEXT
);

CREATE TABLE IF NOT EXISTS recipes (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  packaging NUMERIC NOT NULL DEFAULT 0,
  labor NUMERIC NOT NULL DEFAULT 0,
  other NUMERIC NOT NULL DEFAULT 0,
  yield_qty NUMERIC NOT NULL DEFAULT 0,
  loss_percent NUMERIC NOT NULL DEFAULT 0,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS recipe_items (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  ingredient_id TEXT NOT NULL,
  qty NUMERIC NOT NULL,
  unit TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT,
  unit TEXT NOT NULL DEFAULT 'un',
  cost_mode TEXT NOT NULL DEFAULT 'recipe',
  recipe_id TEXT,
  manual_cost NUMERIC NOT NULL DEFAULT 0,
  price_direct NUMERIC NOT NULL DEFAULT 0,
  price_ifood NUMERIC NOT NULL DEFAULT 0,
  price_99 NUMERIC NOT NULL DEFAULT 0,
  margin NUMERIC NOT NULL DEFAULT 30,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platforms (
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  label TEXT,
  commission NUMERIC NOT NULL DEFAULT 0,
  payment NUMERIC NOT NULL DEFAULT 0,
  extra_percent NUMERIC NOT NULL DEFAULT 0,
  fixed NUMERIC NOT NULL DEFAULT 0,
  commission_base TEXT NOT NULL DEFAULT 'revenue',
  payment_base TEXT NOT NULL DEFAULT 'revenue',
  extra_base TEXT NOT NULL DEFAULT 'revenue',
  subsidy_passthrough NUMERIC NOT NULL DEFAULT 100,
  delivery_mode TEXT NOT NULL DEFAULT 'own',
  PRIMARY KEY (store_id, key)
);

CREATE TABLE IF NOT EXISTS platform_history (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  key TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  changed_by TEXT,
  changes JSONB
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  number TEXT,
  date DATE NOT NULL,
  platform TEXT NOT NULL,
  store_discount NUMERIC NOT NULL DEFAULT 0,
  platform_discount NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending',
  actual_received NUMERIC,
  received_at DATE,
  notes TEXT,
  fee_snapshot JSONB,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT,
  name TEXT,
  qty NUMERIC NOT NULL,
  unit_price NUMERIC NOT NULL,
  unit_cost NUMERIC NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  description TEXT,
  category TEXT,
  type TEXT NOT NULL DEFAULT 'operational',
  amount NUMERIC NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production_batches (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  recipe_id TEXT,
  date DATE NOT NULL,
  qty NUMERIC NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  type TEXT NOT NULL,
  ingredient_id TEXT,
  product_id TEXT,
  qty NUMERIC NOT NULL DEFAULT 0,
  unit TEXT,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  user_id TEXT,
  user_name TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now(),
  entity TEXT NOT NULL,
  entity_id TEXT,
  action TEXT NOT NULL,
  before JSONB,
  after JSONB
);
`;

export async function initSchema() {
  await q(SCHEMA);
  // Bancos criados antes do perfil gestor: atualiza a restrição de perfis.
  await q('ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check');
  await q("ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','gestor','staff'))");
  await q(
    `INSERT INTO stores (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`,
    [STORE_ID],
  );
  for (const [key, label] of [['ifood', 'iFood'], ['99', '99']]) {
    await q(
      `INSERT INTO platforms (store_id, key, label) VALUES ($1, $2, $3)
       ON CONFLICT (store_id, key) DO NOTHING`,
      [STORE_ID, key, label],
    );
  }
}

/** Executa fn quando o banco estiver disponível (o Postgres pode subir depois da API). */
export async function waitForDatabase(attempts = 30) {
  for (let i = 1; i <= attempts; i += 1) {
    try {
      await q('SELECT 1');
      return true;
    } catch (err) {
      if (i === attempts) throw err;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  return false;
}
