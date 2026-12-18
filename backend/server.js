import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { q, tx, initSchema, waitForDatabase, STORE_ID } from './db.js';
import {
  hashPassword, verifyPassword, createSession, sessionCookie, clearCookie,
  currentUser, requireAuth, requireManager, isManager, countUsers, createUser, newId,
} from './auth.js';
import { createEngine } from '../shared/finance.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4000);

const app = express();
app.use(express.json({ limit: '20mb' }));

/* ------------------------------------------------------------------ */
/* Leitura do estado                                                   */
/* ------------------------------------------------------------------ */

const n = (v) => (v === null || v === undefined ? 0 : Number(v));

async function readState() {
  const [store, platforms, categories, suppliers, ingredients, prices, recipes, recipeItems, products, orders, orderItems, expenses, batches, movements, audit] = await Promise.all([
    q('SELECT * FROM stores WHERE id = $1', [STORE_ID]),
    q('SELECT * FROM platforms WHERE store_id = $1 ORDER BY key', [STORE_ID]),
    q('SELECT * FROM categories WHERE store_id = $1 ORDER BY name', [STORE_ID]),
    q('SELECT * FROM suppliers WHERE store_id = $1 ORDER BY name', [STORE_ID]),
    q('SELECT * FROM ingredients WHERE store_id = $1 ORDER BY name', [STORE_ID]),
    q('SELECT * FROM ingredient_prices WHERE ingredient_id IN (SELECT id FROM ingredients WHERE store_id = $1) ORDER BY changed_at DESC', [STORE_ID]),
    q('SELECT * FROM recipes WHERE store_id = $1 ORDER BY name', [STORE_ID]),
    q('SELECT ri.* FROM recipe_items ri JOIN recipes r ON r.id = ri.recipe_id WHERE r.store_id = $1', [STORE_ID]),
    q('SELECT * FROM products WHERE store_id = $1 ORDER BY name', [STORE_ID]),
    q('SELECT * FROM orders WHERE store_id = $1 ORDER BY date DESC, created_at DESC', [STORE_ID]),
    q('SELECT oi.* FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.store_id = $1', [STORE_ID]),
    q('SELECT * FROM expenses WHERE store_id = $1 ORDER BY date DESC', [STORE_ID]),
    q('SELECT * FROM production_batches WHERE store_id = $1 ORDER BY date DESC', [STORE_ID]),
    q('SELECT * FROM stock_movements WHERE store_id = $1 ORDER BY date DESC, created_at DESC', [STORE_ID]),
    q('SELECT * FROM audit_log WHERE store_id = $1 ORDER BY at DESC LIMIT 500', [STORE_ID]),
  ]);

  const s = store.rows[0] || {};

  return {
    version: 1,
    settings: {
      storeName: s.name || 'Doces e Salgados',
      taxRate: n(s.tax_rate),
      stockEnabled: s.stock_enabled !== false,
    },
    platforms: Object.fromEntries(platforms.rows.map((p) => [p.key, {
      label: p.label || (p.key === 'ifood' ? 'iFood' : '99'),
      commission: n(p.commission),
      payment: n(p.payment),
      extraPercent: n(p.extra_percent),
      fixed: n(p.fixed),
      commissionBase: p.commission_base,
      paymentBase: p.payment_base,
      extraBase: p.extra_base,
      subsidyPassthrough: n(p.subsidy_passthrough),
      deliveryMode: p.delivery_mode,
    }])),
    categories: categories.rows.map((c) => ({ id: c.id, name: c.name })),
    suppliers: suppliers.rows.map((c) => ({ id: c.id, name: c.name, contact: c.contact || '', phone: c.phone || '', email: c.email || '', notes: c.notes || '' })),
    ingredients: ingredients.rows.map((i) => ({
      id: i.id,
      name: i.name,
      category: i.category || '',
      baseUnit: i.base_unit,
      purchaseQty: n(i.purchase_qty),
      purchaseUnit: i.purchase_unit,
      purchasePrice: n(i.purchase_price),
      supplierId: i.supplier_id || '',
      supplier: i.supplier || '',
      stockQty: n(i.stock_qty),
      minStock: n(i.min_stock),
      priceHistory: prices.rows.filter((p) => p.ingredient_id === i.id).map((p) => ({ price: n(p.price), purchaseQty: n(p.purchase_qty), purchaseUnit: p.purchase_unit, changedAt: p.changed_at })),
    })),
    recipes: recipes.rows.map((r) => ({
      id: r.id,
      name: r.name,
      packaging: n(r.packaging),
      labor: n(r.labor),
      other: n(r.other),
      yieldQty: n(r.yield_qty),
      lossPercent: n(r.loss_percent),
      notes: r.notes || '',
      items: recipeItems.rows.filter((i) => i.recipe_id === r.id).map((i) => ({ ingredientId: i.ingredient_id, qty: n(i.qty), unit: i.unit })),
    })),
    products: products.rows.map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category || '',
      unit: p.unit,
      costMode: p.cost_mode,
      recipeId: p.recipe_id || '',
      manualCost: n(p.manual_cost),
      priceDirect: n(p.price_direct),
      priceIfood: n(p.price_ifood),
      price99: n(p.price_99),
      margin: n(p.margin),
    })),
    orders: orders.rows.map((o) => ({
      id: o.id,
      number: o.number || '',
      date: o.date instanceof Date ? o.date.toISOString().slice(0, 10) : String(o.date).slice(0, 10),
      platform: o.platform,
      storeDiscount: n(o.store_discount),
      platformDiscount: n(o.platform_discount),
      status: o.status,
      actualReceived: o.actual_received === null ? '' : n(o.actual_received),
      receivedAt: o.received_at ? (o.received_at instanceof Date ? o.received_at.toISOString().slice(0, 10) : String(o.received_at).slice(0, 10)) : '',
      notes: o.notes || '',
      feeSnapshot: o.fee_snapshot || null,
      items: orderItems.rows.filter((i) => i.order_id === o.id).map((i) => ({
        productId: i.product_id || '',
        name: i.name || '',
        qty: n(i.qty),
        unitPrice: n(i.unit_price),
        unitCost: n(i.unit_cost),
      })),
    })),
    expenses: expenses.rows.map((e) => ({
      id: e.id,
      date: e.date instanceof Date ? e.date.toISOString().slice(0, 10) : String(e.date).slice(0, 10),
      description: e.description || '',
      category: e.category || '',
      type: e.type,
      amount: n(e.amount),
    })),
    productionBatches: batches.rows.map((b) => ({
      id: b.id,
      recipeId: b.recipe_id || '',
      date: b.date instanceof Date ? b.date.toISOString().slice(0, 10) : String(b.date).slice(0, 10),
      qty: n(b.qty),
      notes: b.notes || '',
    })),
    stockMovements: movements.rows.map((m) => ({
      id: m.id,
      date: m.date instanceof Date ? m.date.toISOString().slice(0, 10) : String(m.date).slice(0, 10),
      type: m.type,
      ingredientId: m.ingredient_id || '',
      productId: m.product_id || '',
      qty: n(m.qty),
      unit: m.unit || '',
      note: m.note || '',
    })),
    auditLog: audit.rows.map((a) => ({
      id: a.id,
      at: a.at,
      user: a.user_name || '',
      entity: a.entity,
      entityId: a.entity_id,
      action: a.action,
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Escrita por entidade (usada pelo /api/sync)                         */
/* ------------------------------------------------------------------ */

async function audit(client, user, entity, entityId, action, after = null, before = null) {
  await client.query(
    `INSERT INTO audit_log (id, store_id, user_id, user_name, entity, entity_id, action, before, after)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [newId(), STORE_ID, user.id, user.name, entity, entityId, action, before, after],
  );
}

const writers = {
  categories: async (c, o, user) => {
    await c.query(
      `INSERT INTO categories (id, store_id, name) VALUES ($1,$2,$3)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [o.id, STORE_ID, o.name || ''],
    );
  },
  suppliers: async (c, o) => {
    await c.query(
      `INSERT INTO suppliers (id, store_id, name, contact, phone, email, notes) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, contact=EXCLUDED.contact, phone=EXCLUDED.phone,
         email=EXCLUDED.email, notes=EXCLUDED.notes`,
      [o.id, STORE_ID, o.name || '', o.contact || '', o.phone || '', o.email || '', o.notes || ''],
    );
  },
  ingredients: async (c, o) => {
    // Lê o preço anterior antes de gravar, para registrar o histórico de preços.
    const before = await c.query('SELECT purchase_price FROM ingredients WHERE id = $1', [o.id]);
    const previousPrice = before.rows[0] ? n(before.rows[0].purchase_price) : null;
    await c.query(
      `INSERT INTO ingredients (id, store_id, name, category, base_unit, purchase_qty, purchase_unit, purchase_price,
         supplier_id, supplier, stock_qty, min_stock, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, category=EXCLUDED.category, base_unit=EXCLUDED.base_unit,
         purchase_qty=EXCLUDED.purchase_qty, purchase_unit=EXCLUDED.purchase_unit, purchase_price=EXCLUDED.purchase_price,
         supplier_id=EXCLUDED.supplier_id, supplier=EXCLUDED.supplier, stock_qty=EXCLUDED.stock_qty,
         min_stock=EXCLUDED.min_stock, updated_at=now()`,
      [o.id, STORE_ID, o.name || '', o.category || '', o.baseUnit || 'g', n(o.purchaseQty), o.purchaseUnit || 'g',
        n(o.purchasePrice), o.supplierId || null, o.supplier || '', n(o.stockQty), n(o.minStock)],
    );
    // Histórico de preços: registra apenas quando o preço muda.
    if (previousPrice !== null && previousPrice !== n(o.purchasePrice)) {
      await c.query(
        `INSERT INTO ingredient_prices (id, ingredient_id, price, purchase_qty, purchase_unit) VALUES ($1,$2,$3,$4,$5)`,
        [newId(), o.id, n(o.purchasePrice), n(o.purchaseQty), o.purchaseUnit || 'g'],
      );
    }
  },
  recipes: async (c, o) => {
    await c.query(
      `INSERT INTO recipes (id, store_id, name, packaging, labor, other, yield_qty, loss_percent, notes, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, packaging=EXCLUDED.packaging, labor=EXCLUDED.labor,
         other=EXCLUDED.other, yield_qty=EXCLUDED.yield_qty, loss_percent=EXCLUDED.loss_percent,
         notes=EXCLUDED.notes, updated_at=now()`,
      [o.id, STORE_ID, o.name || '', n(o.packaging), n(o.labor), n(o.other), n(o.yieldQty), n(o.lossPercent), o.notes || ''],
    );
    await c.query('DELETE FROM recipe_items WHERE recipe_id = $1', [o.id]);
    for (const it of o.items || []) {
      await c.query(
        'INSERT INTO recipe_items (id, recipe_id, ingredient_id, qty, unit) VALUES ($1,$2,$3,$4,$5)',
        [newId(), o.id, it.ingredientId, n(it.qty), it.unit || 'g'],
      );
    }
  },
  products: async (c, o) => {
    await c.query(
      `INSERT INTO products (id, store_id, name, category, unit, cost_mode, recipe_id, manual_cost,
         price_direct, price_ifood, price_99, margin, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
       ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, category=EXCLUDED.category, unit=EXCLUDED.unit,
         cost_mode=EXCLUDED.cost_mode, recipe_id=EXCLUDED.recipe_id, manual_cost=EXCLUDED.manual_cost,
         price_direct=EXCLUDED.price_direct, price_ifood=EXCLUDED.price_ifood, price_99=EXCLUDED.price_99,
         margin=EXCLUDED.margin, updated_at=now()`,
      [o.id, STORE_ID, o.name || '', o.category || '', o.unit || 'un', o.costMode || 'recipe',
        o.recipeId || null, n(o.manualCost), n(o.priceDirect), n(o.priceIfood), n(o.price99), n(o.margin ?? 30)],
    );
  },
  orders: async (c, o, user) => {
    await c.query(
      `INSERT INTO orders (id, store_id, number, date, platform, store_discount, platform_discount, status,
         actual_received, received_at, notes, fee_snapshot, created_by, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, now())
       ON CONFLICT (id) DO UPDATE SET number=EXCLUDED.number, date=EXCLUDED.date, platform=EXCLUDED.platform,
         store_discount=EXCLUDED.store_discount, platform_discount=EXCLUDED.platform_discount, status=EXCLUDED.status,
         actual_received=EXCLUDED.actual_received, received_at=EXCLUDED.received_at, notes=EXCLUDED.notes,
         fee_snapshot=EXCLUDED.fee_snapshot, updated_at=now()`,
      [o.id, STORE_ID, o.number || '', o.date, o.platform || 'direct', n(o.storeDiscount), n(o.platformDiscount),
        o.status || 'pending', o.actualReceived === '' || o.actualReceived === undefined ? null : n(o.actualReceived),
        o.receivedAt || null, o.notes || '', o.feeSnapshot ? JSON.stringify(o.feeSnapshot) : null, user.id],
    );
    await c.query('DELETE FROM order_items WHERE order_id = $1', [o.id]);
    for (const it of o.items || []) {
      await c.query(
        `INSERT INTO order_items (id, order_id, product_id, name, qty, unit_price, unit_cost) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [newId(), o.id, it.productId || null, it.name || '', n(it.qty), n(it.unitPrice), n(it.unitCost)],
      );
    }
  },
  expenses: async (c, o) => {
    await c.query(
      `INSERT INTO expenses (id, store_id, date, description, category, type, amount) VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (id) DO UPDATE SET date=EXCLUDED.date, description=EXCLUDED.description,
         category=EXCLUDED.category, type=EXCLUDED.type, amount=EXCLUDED.amount`,
      [o.id, STORE_ID, o.date, o.description || '', o.category || '', o.type || 'operational', n(o.amount)],
    );
  },
  productionBatches: async (c, o) => {
    await c.query(
      `INSERT INTO production_batches (id, store_id, recipe_id, date, qty, notes) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO UPDATE SET recipe_id=EXCLUDED.recipe_id, date=EXCLUDED.date, qty=EXCLUDED.qty, notes=EXCLUDED.notes`,
      [o.id, STORE_ID, o.recipeId || null, o.date, n(o.qty), o.notes || ''],
    );
  },
  stockMovements: async (c, o) => {
    await c.query(
      `INSERT INTO stock_movements (id, store_id, date, type, ingredient_id, product_id, qty, unit, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET date=EXCLUDED.date, type=EXCLUDED.type, ingredient_id=EXCLUDED.ingredient_id,
         product_id=EXCLUDED.product_id, qty=EXCLUDED.qty, unit=EXCLUDED.unit, note=EXCLUDED.note`,
      [o.id, STORE_ID, o.date, o.type || 'adjust', o.ingredientId || null, o.productId || null, n(o.qty), o.unit || '', o.note || ''],
    );
  },
};

const deleteTables = {
  categories: 'categories',
  suppliers: 'suppliers',
  ingredients: 'ingredients',
  recipes: 'recipes',
  products: 'products',
  orders: 'orders',
  expenses: 'expenses',
  productionBatches: 'production_batches',
  stockMovements: 'stock_movements',
};

// Administrador e gestor têm acesso administrativo completo; o atendente
// registra vendas e consulta os cadastros.
const MANAGER_WRITE = ['admin', 'gestor'];
const WRITE_PERMISSIONS = {
  orders: [...MANAGER_WRITE, 'staff'],
};

async function bumpVersion(client) {
  const { rows } = await client.query('UPDATE stores SET version = version + 1 WHERE id = $1 RETURNING version', [STORE_ID]);
  return Number(rows[0].version);
}

async function writePlatforms(client, platforms, user) {
  for (const [key, cfg] of Object.entries(platforms || {})) {
    const before = await client.query('SELECT * FROM platforms WHERE store_id=$1 AND key=$2', [STORE_ID, key]);
    await client.query(
      `INSERT INTO platforms (store_id, key, label, commission, payment, extra_percent, fixed,
         commission_base, payment_base, extra_base, subsidy_passthrough, delivery_mode)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (store_id, key) DO UPDATE SET label=EXCLUDED.label, commission=EXCLUDED.commission,
         payment=EXCLUDED.payment, extra_percent=EXCLUDED.extra_percent, fixed=EXCLUDED.fixed,
         commission_base=EXCLUDED.commission_base, payment_base=EXCLUDED.payment_base, extra_base=EXCLUDED.extra_base,
         subsidy_passthrough=EXCLUDED.subsidy_passthrough, delivery_mode=EXCLUDED.delivery_mode`,
      [STORE_ID, key, cfg.label || key, n(cfg.commission), n(cfg.payment), n(cfg.extraPercent), n(cfg.fixed),
        cfg.commissionBase || 'revenue', cfg.paymentBase || 'revenue', cfg.extraBase || 'revenue',
        n(cfg.subsidyPassthrough ?? 100), cfg.deliveryMode || 'own'],
    );
    const old = before.rows[0];
    if (old && (n(old.commission) !== n(cfg.commission) || n(old.payment) !== n(cfg.payment)
      || n(old.extra_percent) !== n(cfg.extraPercent) || n(old.fixed) !== n(cfg.fixed))) {
      await client.query(
        'INSERT INTO platform_history (id, store_id, key, changed_by, changes) VALUES ($1,$2,$3,$4,$5)',
        [newId(), STORE_ID, key, user.name, JSON.stringify({
          commission: n(cfg.commission), payment: n(cfg.payment), extraPercent: n(cfg.extraPercent), fixed: n(cfg.fixed),
        })],
      );
    }
  }
}

async function writeSettings(client, settings) {
  await client.query(
    'UPDATE stores SET name = $1, tax_rate = $2, stock_enabled = $3 WHERE id = $4',
    [settings.storeName || 'Doces e Salgados', n(settings.taxRate), settings.stockEnabled !== false, STORE_ID],
  );
}

/* ------------------------------------------------------------------ */
/* Autenticação                                                        */
/* ------------------------------------------------------------------ */

app.get('/api/health', async (req, res) => {
  try {
    await q('SELECT 1');
    res.json({ ok: true });
  } catch (err) {
    res.status(503).json({ ok: false, error: 'Banco indisponível' });
  }
});

app.get('/api/auth/status', async (req, res, next) => {
  try {
    const user = await currentUser(req);
    const total = await countUsers();
    res.json({ needsBootstrap: total === 0, user });
  } catch (err) { next(err); }
});

app.post('/api/auth/bootstrap', async (req, res, next) => {
  try {
    if (await countUsers() > 0) return res.status(409).json({ error: 'Já existe um administrador cadastrado' });
    const { name, email, password } = req.body || {};
    if (!name || !email || !password || String(password).length < 8) {
      return res.status(400).json({ error: 'Informe nome, e-mail e uma senha com pelo menos 8 caracteres' });
    }
    const user = await createUser({ name, email, password, role: 'admin' });
    const { token, expires } = await createSession(user.id);
    res.setHeader('Set-Cookie', sessionCookie(token, expires));
    return res.status(201).json({ user });
  } catch (err) { return next(err); }
});

app.post('/api/auth/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    const { rows } = await q('SELECT * FROM users WHERE lower(email) = lower($1)', [email || '']);
    const user = rows[0];
    if (!user || !user.active || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'E-mail ou senha inválidos' });
    }
    await q('DELETE FROM sessions WHERE expires_at < now()');
    const { token, expires } = await createSession(user.id);
    res.setHeader('Set-Cookie', sessionCookie(token, expires));
    return res.json({ user: { id: user.id, name: user.name, email: user.email, role: user.role } });
  } catch (err) { return next(err); }
});

app.post('/api/auth/logout', async (req, res) => {
  const raw = req.headers.cookie || '';
  const match = raw.match(/ds_session=([^;]+)/);
  if (match) await q('DELETE FROM sessions WHERE token = $1', [match[1]]);
  res.setHeader('Set-Cookie', clearCookie());
  res.json({ ok: true });
});

app.post('/api/auth/password', requireAuth, async (req, res, next) => {
  try {
    const { current, next: nextPassword } = req.body || {};
    const { rows } = await q('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!verifyPassword(current, rows[0]?.password_hash)) {
      return res.status(400).json({ error: 'Senha atual incorreta' });
    }
    if (!nextPassword || String(nextPassword).length < 8) {
      return res.status(400).json({ error: 'A nova senha precisa ter pelo menos 8 caracteres' });
    }
    await q('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(nextPassword), req.user.id]);
    return res.json({ ok: true });
  } catch (err) { return next(err); }
});

app.post('/api/auth/reset', async (req, res, next) => {
  try {
    const { token, password } = req.body || {};
    const { rows } = await q(
      'SELECT * FROM password_resets WHERE token = $1 AND used_at IS NULL AND expires_at > now()',
      [token || ''],
    );
    if (!rows[0]) return res.status(400).json({ error: 'Token inválido ou expirado' });
    if (!password || String(password).length < 8) return res.status(400).json({ error: 'Senha muito curta' });
    await q('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(password), rows[0].user_id]);
    await q('UPDATE password_resets SET used_at = now() WHERE token = $1', [token]);
    return res.json({ ok: true });
  } catch (err) { return next(err); }
});

/* ------------------------------------------------------------------ */
/* Estado e sincronização                                              */
/* ------------------------------------------------------------------ */

app.get('/api/state', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await q('SELECT version FROM stores WHERE id = $1', [STORE_ID]);
    const db = await readState();
    res.json({ version: Number(rows[0]?.version || 1), user: req.user, db });
  } catch (err) { next(err); }
});

app.post('/api/sync', requireAuth, async (req, res, next) => {
  try {
    const { upserts = {}, deletes = {}, platforms, settings } = req.body || {};
    const canManage = isManager(req.user.role);
    const touched = [...Object.keys(upserts), ...Object.keys(deletes)];

    for (const key of touched) {
      if (!writers[key]) return res.status(400).json({ error: `Coleção desconhecida: ${key}` });
      const allowed = WRITE_PERMISSIONS[key] || MANAGER_WRITE;
      if (!allowed.includes(req.user.role)) {
        return res.status(403).json({ error: `Seu perfil não pode alterar ${key}` });
      }
      if (deletes[key]?.length && !canManage) {
        return res.status(403).json({ error: 'Apenas o administrador ou gestor pode excluir registros' });
      }
    }
    if ((platforms || settings) && !canManage) {
      return res.status(403).json({ error: 'Apenas o administrador ou gestor altera configurações' });
    }

    const version = await tx(async (client) => {
      if (settings) await writeSettings(client, settings);
      if (platforms) await writePlatforms(client, platforms, req.user);

      for (const [key, list] of Object.entries(upserts)) {
        for (const obj of list || []) {
          if (!obj?.id) continue;
          const existing = await client.query(`SELECT 1 FROM ${deleteTables[key]} WHERE id = $1`, [obj.id]);
          await writers[key](client, obj, req.user);
          await audit(client, req.user, key, obj.id, existing.rowCount ? 'update' : 'create', obj);
        }
      }
      for (const [key, ids] of Object.entries(deletes)) {
        for (const id of ids || []) {
          const before = await client.query(`SELECT row_to_json(t) AS row FROM ${deleteTables[key]} t WHERE id = $1`, [id]);
          await client.query(`DELETE FROM ${deleteTables[key]} WHERE id = $1`, [id]);
          await audit(client, req.user, key, id, 'delete', null, before.rows[0]?.row || null);
        }
      }
      return bumpVersion(client);
    });

    res.json({ version });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* Relatórios e exportações                                            */
/* ------------------------------------------------------------------ */

function engineFor(state) {
  return createEngine(() => state);
}

app.get('/api/reports/summary', requireAuth, async (req, res, next) => {
  try {
    const state = await readState();
    const engine = engineFor(state);
    const from = req.query.from || '0000-01-01';
    const to = req.query.to || '9999-12-31';
    const platform = req.query.platform;
    const inRange = (o) => o.date >= from && o.date <= to && (!platform || o.platform === platform);

    const orders = state.orders.filter((o) => engine.activeOrder(o) && inRange(o));
    const totals = engine.totalOrders(inRange, state.orders);
    const byChannel = ['direct', 'ifood', '99'].map((k) => ({
      platform: k,
      ...engine.totalOrders((o) => inRange(o) && o.platform === k, state.orders),
    }));
    const byProduct = {};
    for (const o of orders) {
      for (const it of engine.orderItemBreakdown(o)) {
        const key = it.name || 'Produto';
        const cur = byProduct[key] || { name: key, qty: 0, gross: 0, net: 0, cogs: 0, profit: 0 };
        cur.qty += it.qty;
        cur.gross += it.gross;
        cur.net += it.net;
        cur.cogs += it.cogs;
        cur.profit += it.profit;
        byProduct[key] = cur;
      }
    }
    const expenses = state.expenses
      .filter((e) => e.date >= from && e.date <= to && e.type === 'operational')
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const pending = orders
      .filter((o) => o.platform !== 'direct' && o.status !== 'received')
      .reduce((s, o) => s + Math.max(0, engine.calcOrder(o).net - Number(o.actualReceived || 0)), 0);
    const received = orders
      .filter((o) => o.platform !== 'direct')
      .reduce((s, o) => s + Number(o.actualReceived || 0), 0);

    res.json({
      period: { from, to },
      totals: {
        ...totals,
        ticket: totals.count ? totals.gross / totals.count : 0,
        expenses,
        profitAfterExpenses: totals.profit - expenses,
        pending,
        received,
      },
      byChannel,
      byProduct: Object.values(byProduct).sort((a, b) => b.gross - a.gross),
    });
  } catch (err) { next(err); }
});

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const csv = (rows) => '\uFEFF' + rows.map((r) => r.map(csvCell).join(';')).join('\n');

app.get('/api/export/orders.csv', requireAuth, async (req, res, next) => {
  try {
    const state = await readState();
    const engine = engineFor(state);
    const rows = [['Pedido', 'Data', 'Canal', 'Bruto', 'Desconto loja', 'Desconto plataforma', 'Taxas', 'Líquido estimado', 'Custo produtos', 'Lucro estimado', 'Status', 'Recebido']];
    for (const o of state.orders) {
      const x = engine.calcOrder(o);
      rows.push([o.number, o.date, o.platform, x.gross.toFixed(2), x.storeDiscount.toFixed(2), x.platformDiscount.toFixed(2),
        x.fees.total.toFixed(2), x.net.toFixed(2), x.cogs.toFixed(2), x.profit.toFixed(2), o.status, o.actualReceived || '']);
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="doces-e-salgados-vendas.csv"');
    res.send(csv(rows));
  } catch (err) { next(err); }
});

app.get('/api/backup', requireAuth, async (req, res, next) => {
  try {
    const db = await readState();
    res.setHeader('Content-Disposition', `attachment; filename="backup-doces-e-salgados-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json(db);
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------------ */
/* Importação de dados (backup / migração do navegador)                */
/* ------------------------------------------------------------------ */

async function importState(client, db, user) {
  await client.query('DELETE FROM order_items');
  await client.query('DELETE FROM orders');
  await client.query('DELETE FROM recipe_items');
  await client.query('DELETE FROM recipes');
  await client.query('DELETE FROM products');
  await client.query('DELETE FROM ingredient_prices');
  await client.query('DELETE FROM ingredients');
  await client.query('DELETE FROM suppliers');
  await client.query('DELETE FROM categories');
  await client.query('DELETE FROM expenses');
  await client.query('DELETE FROM production_batches');
  await client.query('DELETE FROM stock_movements');

  if (db.settings) await writeSettings(client, db.settings);
  if (db.platforms) await writePlatforms(client, db.platforms, user);

  const counts = {};
  for (const key of ['categories', 'suppliers', 'ingredients', 'recipes', 'products', 'orders', 'expenses', 'productionBatches', 'stockMovements']) {
    counts[key] = 0;
    for (const obj of db[key] || []) {
      if (!obj?.id) continue;
      await writers[key](client, obj, user);
      counts[key] += 1;
    }
  }
  await audit(client, user, 'store', STORE_ID, 'import', { counts });
  return counts;
}

app.post('/api/restore', requireAuth, requireManager, async (req, res, next) => {
  try {
    const db = req.body?.db;
    if (!db || typeof db !== 'object') return res.status(400).json({ error: 'Backup inválido' });
    const counts = await tx(async (client) => {
      const c = await importState(client, db, req.user);
      await bumpVersion(client);
      return c;
    });
    return res.json({ ok: true, counts });
  } catch (err) { return next(err); }
});

app.post('/api/migrate/local', requireAuth, requireManager, async (req, res, next) => {
  try {
    const db = req.body?.db;
    if (!db || typeof db !== 'object') return res.status(400).json({ error: 'Dados inválidos' });
    const { rows } = await q('SELECT count(*)::int AS n FROM orders WHERE store_id = $1', [STORE_ID]);
    if (rows[0].n > 0) return res.status(409).json({ error: 'A loja já possui pedidos no servidor' });
    const counts = await tx(async (client) => {
      const c = await importState(client, db, req.user);
      await bumpVersion(client);
      return c;
    });
    return res.json({ ok: true, counts });
  } catch (err) { return next(err); }
});

/* ------------------------------------------------------------------ */
/* Usuários (somente administrador)                                    */
/* ------------------------------------------------------------------ */

app.get('/api/users', requireAuth, requireManager, async (req, res, next) => {
  try {
    const { rows } = await q(
      'SELECT id, name, email, role, active, created_at FROM users WHERE store_id = $1 ORDER BY name',
      [STORE_ID],
    );
    res.json(rows);
  } catch (err) { next(err); }
});

app.post('/api/users', requireAuth, requireManager, async (req, res, next) => {
  try {
    const { name, email, password, role } = req.body || {};
    if (!name || !email || !password) return res.status(400).json({ error: 'Preencha nome, e-mail e senha' });
    if (String(password).length < 8) return res.status(400).json({ error: 'A senha precisa ter pelo menos 8 caracteres' });
    if (!['admin', 'gestor', 'staff'].includes(role)) return res.status(400).json({ error: 'Perfil inválido' });
    const exists = await q('SELECT 1 FROM users WHERE lower(email) = lower($1)', [email]);
    if (exists.rowCount) return res.status(409).json({ error: 'Já existe um usuário com este e-mail' });
    const user = await createUser({ name, email, password, role });
    await q('INSERT INTO audit_log (id, store_id, user_id, user_name, entity, entity_id, action, after) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [newId(), STORE_ID, req.user.id, req.user.name, 'users', user.id, 'create', JSON.stringify({ email: user.email, role })]);
    return res.status(201).json(user);
  } catch (err) { return next(err); }
});

app.patch('/api/users/:id', requireAuth, requireManager, async (req, res, next) => {
  try {
    const { name, role, active } = req.body || {};
    const { rows } = await q('SELECT * FROM users WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Usuário não encontrado' });
    if (role && !['admin', 'gestor', 'staff'].includes(role)) return res.status(400).json({ error: 'Perfil inválido' });
    if (rows[0].id === req.user.id && ((role && !isManager(role)) || active === false)) {
      return res.status(400).json({ error: 'Você não pode remover seu próprio acesso administrativo' });
    }
    await q('UPDATE users SET name = COALESCE($1, name), role = COALESCE($2, role), active = COALESCE($3, active) WHERE id = $4',
      [name || null, role || null, active === undefined ? null : active, req.params.id]);
    await q('INSERT INTO audit_log (id, store_id, user_id, user_name, entity, entity_id, action, after) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
      [newId(), STORE_ID, req.user.id, req.user.name, 'users', req.params.id, 'update', JSON.stringify({ name, role, active })]);
    const updated = await q('SELECT id, name, email, role, active FROM users WHERE id = $1', [req.params.id]);
    return res.json(updated.rows[0]);
  } catch (err) { return next(err); }
});

app.delete('/api/users/:id', requireAuth, requireManager, async (req, res, next) => {
  try {
    if (req.params.id === req.user.id) return res.status(400).json({ error: 'Você não pode excluir seu próprio usuário' });
    const { rows } = await q("SELECT count(*)::int AS n FROM users WHERE role IN ('admin','gestor') AND active AND id <> $1", [req.params.id]);
    const target = await q('SELECT role FROM users WHERE id = $1', [req.params.id]);
    if (isManager(target.rows[0]?.role) && rows[0].n === 0) {
      return res.status(400).json({ error: 'É necessário manter ao menos um administrador ou gestor ativo' });
    }
    await q('DELETE FROM users WHERE id = $1', [req.params.id]);
    await q('INSERT INTO audit_log (id, store_id, user_id, user_name, entity, entity_id, action) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [newId(), STORE_ID, req.user.id, req.user.name, 'users', req.params.id, 'delete']);
    return res.json({ ok: true });
  } catch (err) { return next(err); }
});

app.post('/api/users/:id/reset-token', requireAuth, requireManager, async (req, res, next) => {
  try {
    const { rows } = await q('SELECT id FROM users WHERE id = $1', [req.params.id]);
    if (!rows[0]) return res.status(404).json({ error: 'Usuário não encontrado' });
    const token = newId().replace(/-/g, '');
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await q('INSERT INTO password_resets (token, user_id, expires_at) VALUES ($1,$2,$3)', [token, req.params.id, expires]);
    return res.json({ token, expiresAt: expires });
  } catch (err) { return next(err); }
});

/* ------------------------------------------------------------------ */
/* Frontend compilado (produção)                                       */
/* ------------------------------------------------------------------ */

const dist = path.join(__dirname, '..', 'dist');
if (existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Erro interno do servidor' });
});

async function start() {
  await waitForDatabase();
  await initSchema();
  app.listen(PORT, '0.0.0.0', () => console.log(`API Doces e Salgados em http://0.0.0.0:${PORT}`));
}

start().catch((err) => {
  console.error('Falha ao iniciar a API:', err);
  process.exit(1);
});
