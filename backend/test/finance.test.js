import test from 'node:test';
import assert from 'node:assert/strict';
import { createEngine } from '../../shared/finance.js';

function setup() {
  const db = {
    ingredients: [
      { id: 'leite', name: 'Leite condensado', baseUnit: 'g', purchaseQty: 1, purchaseUnit: 'kg', purchasePrice: 10 },
    ],
    recipes: [
      { id: 'brig', name: 'Brigadeiro', yieldQty: 20, lossPercent: 0, packaging: 4, labor: 6, other: 0, items: [{ ingredientId: 'leite', qty: 400, unit: 'g' }] },
    ],
    products: [{ id: 'p1', name: 'Brigadeiro', costMode: 'recipe', recipeId: 'brig', priceDirect: 3 }],
    platforms: {
      ifood: { commission: 12, payment: 3, extraPercent: 0, fixed: 1, commissionBase: 'gross', paymentBase: 'gross', extraBase: 'gross', subsidyPassthrough: 100 },
      '99': { commission: 0, payment: 0, extraPercent: 0, fixed: 0, subsidyPassthrough: 0 },
    },
  };
  return { db, engine: createEngine(() => db) };
}

test('exemplo obrigatório do pedido (bruto 100, descontos 10 e 5)', () => {
  const { engine } = setup();
  const order = {
    platform: 'ifood',
    storeDiscount: 10,
    platformDiscount: 5,
    items: [{ qty: 1, unitPrice: 100, unitCost: 30 }],
  };
  const x = engine.calcOrder(order);

  assert.equal(x.gross, 100);
  assert.equal(x.storeDiscount, 10);
  assert.equal(x.platformDiscount, 5);
  assert.equal(x.customerPaid, 85);
  assert.equal(x.subsidyReceived, 5, 'subsídio repassado integralmente');
  assert.equal(x.revenue, 90, 'receita da loja antes das taxas');
  assert.equal(x.fees.commission, 12);
  assert.equal(x.fees.payment, 3);
  assert.equal(x.fees.fixed, 1);
  assert.equal(x.fees.total, 16);
  assert.equal(x.net, 74, 'valor líquido estimado');
  assert.equal(x.cogs, 30, 'custo de fabricação');
  assert.equal(x.profit, 44, 'lucro do pedido antes das demais despesas');
});

test('subsídio sem repasse não entra na receita da loja', () => {
  const { engine } = setup();
  const order = { platform: 'ifood', storeDiscount: 10, platformDiscount: 5, items: [{ qty: 1, unitPrice: 100, unitCost: 30 }] };
  const x = engine.calcOrder({ ...order, feeSnapshot: { ...engine.platformCfg('ifood'), subsidyPassthrough: 0 } });
  assert.equal(x.subsidyReceived, 0);
  assert.equal(x.revenue, 85);
  assert.equal(x.net, 69);
  assert.equal(x.profit, 39);
});

test('repasse parcial de 50% do subsídio', () => {
  const { engine } = setup();
  const order = { platform: 'ifood', storeDiscount: 10, platformDiscount: 5, items: [{ qty: 1, unitPrice: 100, unitCost: 30 }] };
  const x = engine.calcOrder({ ...order, feeSnapshot: { ...engine.platformCfg('ifood'), subsidyPassthrough: 50 } });
  assert.equal(x.subsidyReceived, 2.5);
  assert.equal(x.revenue, 87.5);
});

test('custo unitário da receita: lote de R$ 30 rendendo 20 unidades = R$ 1,50', () => {
  const { db, engine } = setup();
  db.ingredients[0].purchasePrice = 20; // 400 g a R$ 20/kg = R$ 8
  const recipe = { ...db.recipes[0], packaging: 10, labor: 12, other: 0 };
  const b = engine.recipeBreakdown(recipe);
  assert.equal(b.batch, 30);
  assert.equal(b.unit, 1.5);
});

test('preço sugerido por margem sobre a receita líquida respeita as taxas', () => {
  const { engine } = setup();
  const price = engine.suggestPrice(10, 'ifood', { mode: 'margin', value: 20 });
  const cfg = engine.platformCfg('ifood');
  const fees = engine.calcFees('ifood', price, 0, 0, cfg);
  const net = price - fees.total;
  assert.ok(Math.abs((net - 10) / net - 0.2) < 1e-9, 'margem líquida de 20%');
});

test('acréscimo sobre o custo é diferente de margem sobre a receita', () => {
  const { engine } = setup();
  const margin = engine.suggestPrice(10, 'direct', { mode: 'margin', value: 50 });
  const markup = engine.suggestPrice(10, 'direct', { mode: 'markup', value: 50 });
  assert.equal(margin, 20);
  assert.equal(markup, 15);
});

test('descontos e taxas do pedido são distribuídos por item nos relatórios', () => {
  const { engine } = setup();
  const order = {
    platform: 'ifood',
    storeDiscount: 10,
    platformDiscount: 0,
    items: [
      { name: 'A', qty: 1, unitPrice: 60, unitCost: 10 },
      { name: 'B', qty: 1, unitPrice: 40, unitCost: 20 },
    ],
  };
  const items = engine.orderItemBreakdown(order);
  assert.equal(Math.round(items[0].gross), 60);
  assert.equal(Math.round(items[0].revenue), 54);
  assert.equal(Math.round(items[1].revenue), 36);
  const totalProfit = items.reduce((s, i) => s + i.profit, 0);
  assert.ok(Math.abs(totalProfit - engine.calcOrder(order).profit) < 1e-9, 'soma dos itens = lucro do pedido');
});
