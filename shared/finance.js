/**
 * Motor financeiro canônico — usado pela interface e pela API.
 *
 * Toda a matemática de custos, taxas, descontos e lucro vive aqui, para que
 * telas, relatórios e o servidor cheguem sempre ao mesmo número.
 *
 * createEngine(getDb) recebe uma função que devolve o estado atual
 * (ingredientes, receitas, produtos e configurações das plataformas).
 */

export const BASE_FACTORS = { kg: 1000, g: 1, L: 1000, ml: 1, un: 1, pacote: 1, caixa: 1 };

export const PLATFORM_DEFAULTS = {
  label: '',
  commission: 0,
  payment: 0,
  extraPercent: 0,
  fixed: 0,
  commissionBase: 'revenue',
  paymentBase: 'revenue',
  extraBase: 'revenue',
  // Percentual do desconto subsidiado pela plataforma que é efetivamente repassado à loja.
  subsidyPassthrough: 100,
  deliveryMode: 'own',
};

export function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

export function ingredientBaseQty(qty, unit, base) {
  if (base === 'g' && (unit === 'kg' || unit === 'g')) return qty * BASE_FACTORS[unit];
  if (base === 'ml' && (unit === 'L' || unit === 'ml')) return qty * BASE_FACTORS[unit];
  if (base === 'un' && unit === 'un') return qty;
  return NaN;
}

export function baseLabel(v) {
  return v === 'gross' ? 'Valor bruto' : v === 'customer' ? 'Valor pago pelo cliente' : 'Receita após desconto da loja';
}

export function createEngine(getDb = () => ({})) {
  function ingredientCostPerBase(i) {
    const q = ingredientBaseQty(num(i.purchaseQty), i.purchaseUnit, i.baseUnit);
    return q > 0 ? num(i.purchasePrice) / q : 0;
  }

  function recipeBreakdown(r) {
    const db = getDb() || {};
    let total = 0;
    const lines = (r.items || []).map((it) => {
      const ing = (db.ingredients || []).find((x) => x.id === it.ingredientId);
      const q = ing ? ingredientBaseQty(num(it.qty), it.unit, ing.baseUnit) : NaN;
      const c = ing && Number.isFinite(q) ? q * ingredientCostPerBase(ing) : 0;
      total += c;
      return {
        ingredientId: it.ingredientId,
        name: ing?.name || 'Ingrediente removido',
        qty: it.qty,
        unit: it.unit,
        cost: c,
        missing: !ing || !Number.isFinite(q),
      };
    });
    const extras = num(r.packaging) + num(r.labor) + num(r.other);
    const beforeLoss = total + extras;
    const yieldQty = Math.max(0, num(r.yieldQty));
    const effectiveYield = yieldQty * (1 - Math.min(99, Math.max(0, num(r.lossPercent))) / 100);
    return {
      lines,
      ingredients: total,
      extras,
      batch: beforeLoss,
      yieldQty,
      effectiveYield,
      unit: effectiveYield > 0 ? beforeLoss / effectiveYield : 0,
      missing: lines.some((x) => x.missing),
    };
  }

  function recipeUnitCost(r) {
    return recipeBreakdown(r).unit;
  }

  function productCost(p) {
    const db = getDb() || {};
    if (p.costMode === 'recipe') {
      const r = (db.recipes || []).find((x) => x.id === p.recipeId);
      return r ? recipeUnitCost(r) : 0;
    }
    return num(p.manualCost);
  }

  function channelPrice(p, platform) {
    return num(platform === 'ifood' ? p.priceIfood : platform === '99' ? p.price99 : p.priceDirect) || num(p.priceDirect);
  }

  function platformCfg(channel) {
    const db = getDb() || {};
    return { ...PLATFORM_DEFAULTS, ...((db.platforms || {})[channel] || {}) };
  }

  function baseFor(base, gross, revenue, customerPaid) {
    return base === 'gross' ? gross : base === 'customer' ? customerPaid : revenue;
  }

  /**
   * Taxas do pedido.
   * - revenue: valor bruto menos o desconto custeado pela loja, somado à parcela
   *   do desconto da plataforma que efetivamente é repassada.
   * - customerPaid: o que o cliente pagou.
   * - gross: valor bruto dos produtos.
   */
  function calcFees(channel, gross, storeDiscount, platformDiscount, cfgOverride) {
    if (channel === 'direct') return { commission: 0, payment: 0, extra: 0, fixed: 0, total: 0 };
    const cfg = { ...platformCfg(channel), ...(cfgOverride || {}) };
    const pass = Math.min(100, Math.max(0, num(cfg.subsidyPassthrough ?? 100))) / 100;
    const revenue = Math.max(0, gross - storeDiscount - platformDiscount * (1 - pass));
    const customerPaid = Math.max(0, gross - storeDiscount - platformDiscount);
    const commission = baseFor(cfg.commissionBase, gross, revenue, customerPaid) * num(cfg.commission) / 100;
    const payment = baseFor(cfg.paymentBase, gross, revenue, customerPaid) * num(cfg.payment) / 100;
    const extra = baseFor(cfg.extraBase, gross, revenue, customerPaid) * num(cfg.extraPercent) / 100;
    const fixed = num(cfg.fixed);
    return { commission, payment, extra, fixed, total: commission + payment + extra + fixed };
  }

  function calcOrder(o) {
    const items = o.items || [];
    const gross = items.reduce((s, it) => s + num(it.qty) * num(it.unitPrice), 0);
    const storeDiscount = Math.min(gross, Math.max(0, num(o.storeDiscount)));
    const platformDiscount = Math.min(Math.max(0, gross - storeDiscount), Math.max(0, num(o.platformDiscount)));
    const snapshot = o.feeSnapshot || null;
    const pass = Math.min(100, Math.max(0, num(snapshot?.subsidyPassthrough ?? o.subsidyPassthrough ?? platformCfg(o.platform).subsidyPassthrough ?? 100))) / 100;
    const subsidyReceived = platformDiscount * pass;
    const subsidyLost = platformDiscount - subsidyReceived;
    const revenue = Math.max(0, gross - storeDiscount - subsidyLost);
    const fees = calcFees(o.platform, gross, storeDiscount, platformDiscount, snapshot);
    const net = Math.max(0, revenue - fees.total);
    const cogs = items.reduce((s, it) => s + num(it.qty) * num(it.unitCost), 0);
    const customerPaid = Math.max(0, gross - storeDiscount - platformDiscount);
    const profit = net - cogs;
    return {
      gross,
      storeDiscount,
      platformDiscount,
      subsidyReceived,
      subsidyLost,
      customerPaid,
      revenue,
      fees,
      net,
      cogs,
      profit,
      margin: net > 0 ? (profit / net) * 100 : 0,
    };
  }

  function activeOrder(o) {
    return !['cancelled', 'refunded'].includes(o.status);
  }

  function totalOrders(filter = () => true, orders) {
    const db = getDb() || {};
    const list = orders || db.orders || [];
    return list.filter((o) => activeOrder(o) && filter(o)).reduce((s, o) => {
      const x = calcOrder(o);
      return {
        gross: s.gross + x.gross,
        net: s.net + x.net,
        fees: s.fees + x.fees.total,
        cogs: s.cogs + x.cogs,
        profit: s.profit + x.profit,
        storeDiscount: s.storeDiscount + x.storeDiscount,
        platformDiscount: s.platformDiscount + x.platformDiscount,
        subsidyReceived: s.subsidyReceived + x.subsidyReceived,
        revenue: s.revenue + x.revenue,
        count: s.count + 1,
      };
    }, { gross: 0, net: 0, fees: 0, cogs: 0, profit: 0, storeDiscount: 0, platformDiscount: 0, subsidyReceived: 0, revenue: 0, count: 0 });
  }

  /**
   * Distribui descontos gerais e taxas do pedido entre os itens, proporcionalmente
   * ao valor bruto de cada item. Usado nos relatórios por produto.
   */
  function orderItemBreakdown(o) {
    const x = calcOrder(o);
    const items = o.items || [];
    const gross = x.gross || 1;
    return items.map((it) => {
      const itemGross = num(it.qty) * num(it.unitPrice);
      const share = itemGross / gross;
      const cogs = num(it.qty) * num(it.unitCost);
      const revenue = itemGross - x.storeDiscount * share - x.subsidyLost * share;
      const fees = x.fees.total * share;
      const net = Math.max(0, revenue - fees);
      return {
        name: it.name || 'Produto',
        productId: it.productId,
        qty: num(it.qty),
        gross: itemGross,
        revenue,
        fees,
        net,
        cogs,
        profit: net - cogs,
        margin: net > 0 ? ((net - cogs) / net) * 100 : 0,
      };
    });
  }

  /**
   * Preço sugerido.
   * mode = 'margin'  → margem desejada sobre a receita líquida (padrão do app)
   * mode = 'markup'  → acréscimo percentual sobre o custo
   */
  function suggestPrice(cost, channel, { mode = 'margin', value = 30, extraCost = 0 } = {}) {
    const base = num(cost) + num(extraCost);
    if (channel === 'direct') {
      if (mode === 'markup') return base * (1 + Math.max(0, num(value)) / 100);
      const d = 1 - Math.min(90, Math.max(0, num(value))) / 100;
      return d > 0 ? base / d : 0;
    }
    const cfg = platformCfg(channel);
    const rate = (num(cfg.commission) + num(cfg.payment) + num(cfg.extraPercent)) / 100;
    const d = mode === 'markup'
      ? 1 - rate
      : 1 - rate - Math.min(90, Math.max(0, num(value))) / 100;
    if (d <= 0) return 0;
    const target = mode === 'markup' ? base * (1 + num(value) / 100) : base / (1 - Math.min(90, Math.max(0, num(value))) / 100);
    return (target + num(cfg.fixed)) / (1 - rate);
  }

  function recommendedPriceWithMargin(cost, channel, margin) {
    return suggestPrice(cost, channel, { mode: 'margin', value: margin });
  }

  function discountAmount(mode, value, gross) {
    return Math.max(0, mode === 'percent' ? (gross * num(value)) / 100 : num(value));
  }

  return {
    num,
    ingredientBaseQty,
    ingredientCostPerBase,
    recipeBreakdown,
    recipeUnitCost,
    productCost,
    channelPrice,
    platformCfg,
    baseFor,
    baseLabel,
    calcFees,
    calcOrder,
    activeOrder,
    totalOrders,
    orderItemBreakdown,
    suggestPrice,
    recommendedPriceWithMargin,
    discountAmount,
  };
}
