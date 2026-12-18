/**
 * Módulos adicionais (fornecedores, estoque, produção, usuários e histórico).
 * Usam exatamente as mesmas classes CSS e o mesmo modal do aplicativo original,
 * para que a interface permaneça idêntica.
 */
import { api } from './api.js';

let ctx = null;
let submitHandler = null;
let usersCache = [];
let usersLoaded = false;

/** Administrador e gestor têm acesso administrativo completo. */
const MANAGER_ROLES = ['admin', 'gestor'];
const isManager = (role) => MANAGER_ROLES.includes(role);
const ROLE_LABEL = { admin: 'Administrador', gestor: 'Gestor', staff: 'Atendente' };

const TYPE_LABEL = { purchase: 'Compra', loss: 'Perda', adjust: 'Ajuste', production: 'Produção', sale: 'Venda', production_in: 'Entrada de produção' };
const ENTITY_LABEL = {
  orders: 'Pedidos', products: 'Produtos', ingredients: 'Ingredientes', recipes: 'Receitas',
  expenses: 'Despesas', suppliers: 'Fornecedores', categories: 'Categorias',
  productionBatches: 'Produção', stockMovements: 'Estoque', users: 'Usuários', store: 'Loja',
};

function fmtDateTime(v) {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('pt-BR');
}

/* ------------------------------------------------------------------ */
/* Fornecedores                                                        */
/* ------------------------------------------------------------------ */

function renderSuppliers() {
  const list = [...(ctx.db.suppliers || [])].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  return `<div class="toolbar"><div><h2>Fornecedores</h2><p>Cadastre quem vende os ingredientes e acompanhe os vínculos.</p></div>
    <button class="btn primary" data-x-open="supplier">＋ Novo fornecedor</button></div>
    <section class="panel"><div class="table-wrap">${list.length ? `<table><thead><tr><th>Fornecedor</th><th>Contato</th><th>Telefone</th><th>E-mail</th><th>Ingredientes</th><th></th></tr></thead><tbody>
      ${list.map((s) => {
        const linked = (ctx.db.ingredients || []).filter((i) => i.supplierId === s.id).length;
        return `<tr><td><strong>${ctx.esc(s.name)}</strong></td><td>${ctx.esc(s.contact || '—')}</td><td>${ctx.esc(s.phone || '—')}</td><td>${ctx.esc(s.email || '—')}</td><td>${linked}</td>
          <td class="right"><button class="btn small" data-x-edit="supplier" data-x-id="${s.id}">Editar</button>
          <button class="btn small danger" data-x-delete="supplier" data-x-id="${s.id}">Excluir</button></td></tr>`;
      }).join('')}</tbody></table>` : ctx.empty('Nenhum fornecedor cadastrado', 'Cadastre fornecedores para vincular aos ingredientes.', '<button class="btn primary" data-x-open="supplier">＋ Cadastrar fornecedor</button>')}</div></section>`;
}

function supplierForm(o = {}) {
  return `<input type="hidden" name="id" value="${ctx.esc(o.id || '')}">
    <div class="form-grid">
      <div class="field span2"><label>Nome *</label><input name="name" required value="${ctx.esc(o.name || '')}" placeholder="Ex.: Distribuidora Doce Mel"></div>
      <div class="field"><label>Contato</label><input name="contact" value="${ctx.esc(o.contact || '')}" placeholder="Pessoa de contato"></div>
      <div class="field"><label>Telefone</label><input name="phone" value="${ctx.esc(o.phone || '')}" placeholder="(00) 00000-0000"></div>
      <div class="field span2"><label>E-mail</label><input name="email" type="email" value="${ctx.esc(o.email || '')}"></div>
      <div class="field span2"><label>Observações</label><input name="notes" value="${ctx.esc(o.notes || '')}" placeholder="Prazos, condições de pagamento..."></div>
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Estoque                                                             */
/* ------------------------------------------------------------------ */

function baseQty(ing, qty, unit) {
  const value = ctx.engine.ingredientBaseQty(ctx.num(qty), unit, ing.baseUnit);
  return Number.isFinite(value) ? value : NaN;
}

function productStock(productId) {
  return (ctx.db.stockMovements || [])
    .filter((m) => m.productId === productId)
    .reduce((s, m) => s + (['production_in', 'adjust'].includes(m.type) ? ctx.num(m.qty) : -ctx.num(m.qty)), 0);
}

function renderStock() {
  const enabled = ctx.db.settings?.stockEnabled !== false;
  const ings = [...(ctx.db.ingredients || [])].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  const low = ings.filter((i) => ctx.num(i.minStock) > 0 && ctx.num(i.stockQty) <= ctx.num(i.minStock));
  const movements = [...(ctx.db.stockMovements || [])].sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 40);
  const products = (ctx.db.products || []).map((p) => ({ p, stock: productStock(p.id) }));

  return `<div class="toolbar"><div><h2>Estoque e produção</h2><p>Compras, perdas e saldo dos ingredientes e produtos acabados.</p></div>
    <div class="quick-actions">
      ${isManager(ctx.role) ? `<button class="btn" data-x-toggle-stock="1">${enabled ? 'Desativar controle' : 'Ativar controle'}</button>` : ''}
      <button class="btn primary" data-x-open="stock" ${enabled ? '' : 'disabled'}>＋ Movimentar estoque</button>
    </div></div>
    ${enabled ? '' : '<div class="notice">O controle de estoque está desativado. Nenhuma baixa automática é feita nas vendas e na produção.</div>'}
    <div class="grid stats">
      ${ctx.stat('Itens com estoque baixo', String(low.length), low.length ? low.map((i) => ctx.esc(i.name)).join(', ') : 'Tudo em nível adequado', '⚠️', low.length ? 'negative' : '')}
      ${ctx.stat('Ingredientes controlados', String(ings.length), 'Com saldo em unidade-base', '🥣')}
      ${ctx.stat('Produtos acabados', String(products.filter((x) => x.stock > 0).length), 'Com saldo disponível', '🍰')}
      ${ctx.stat('Movimentações', String((ctx.db.stockMovements || []).length), 'Compras, perdas e produção', '📦')}
    </div>
    <div class="grid two-col">
      <section class="panel"><div class="panel-head"><div><h2>Saldo por ingrediente</h2><div class="panel-sub">Em unidade-base de cada item</div></div></div>
        <div class="table-wrap">${ings.length ? `<table><thead><tr><th>Ingrediente</th><th>Saldo</th><th>Mínimo</th><th>Situação</th></tr></thead><tbody>
          ${ings.map((i) => {
            const q = ctx.num(i.stockQty);
            const min = ctx.num(i.minStock);
            const status = min > 0 && q <= min ? '<span class="pill red">Repor</span>' : '<span class="pill green">Ok</span>';
            return `<tr><td><strong>${ctx.esc(i.name)}</strong></td><td>${q.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${ctx.esc(i.baseUnit)}</td><td>${min ? min.toLocaleString('pt-BR') + ' ' + ctx.esc(i.baseUnit) : '—'}</td><td>${status}</td></tr>`;
          }).join('')}</tbody></table>` : ctx.empty('Nenhum ingrediente', 'Cadastre ingredientes para controlar o estoque.')}</div>
      </section>
      <section class="panel"><div class="panel-head"><div><h2>Produtos acabados</h2><div class="panel-sub">Saldo vindo da produção e das vendas</div></div>
        <button class="btn small" data-x-open="production" ${enabled ? '' : 'disabled'}>＋ Registrar produção</button></div>
        ${products.length ? products.map(({ p, stock }) => `<div class="small-kpi"><span>${ctx.esc(p.name)}</span><strong>${stock.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${ctx.esc(p.unit || 'un')}</strong></div>`).join('') : ctx.empty('Nenhum produto', 'Cadastre produtos para acompanhar o estoque acabado.')}
      </section>
    </div>
    <section class="panel"><div class="panel-head"><div><h2>Movimentações recentes</h2><div class="panel-sub">Últimos lançamentos de estoque</div></div></div>
      <div class="table-wrap">${movements.length ? `<table><thead><tr><th>Data</th><th>Tipo</th><th>Item</th><th>Quantidade</th><th>Observação</th></tr></thead><tbody>
        ${movements.map((m) => {
          const ing = (ctx.db.ingredients || []).find((i) => i.id === m.ingredientId);
          const prod = (ctx.db.products || []).find((p) => p.id === m.productId);
          return `<tr><td>${ctx.fmtDate(m.date)}</td><td>${TYPE_LABEL[m.type] || m.type}</td><td>${ctx.esc(ing?.name || prod?.name || '—')}</td><td>${ctx.num(m.qty).toLocaleString('pt-BR', { maximumFractionDigits: 2 })} ${ctx.esc(m.unit || '')}</td><td>${ctx.esc(m.note || '—')}</td></tr>`;
        }).join('')}</tbody></table>` : ctx.empty('Nenhuma movimentação', 'Registre uma compra ou produção para começar.')}</div>
    </section>`;
}

function stockForm() {
  const ings = (ctx.db.ingredients || []).map((i) => ({ value: i.id, label: `${i.name} (${i.baseUnit})` }));
  return `<div class="form-grid">
      ${ctx.selectField('movementType', 'Tipo de movimentação', [
        { value: 'purchase', label: 'Compra de ingrediente' },
        { value: 'loss', label: 'Perda / desperdício' },
        { value: 'adjust', label: 'Ajuste de saldo' },
      ], 'purchase', { required: true })}
      ${ctx.selectField('ingredientId', 'Ingrediente', ings, '', { required: true })}
      <div class="field"><label>Data *</label><input name="date" type="date" required value="${ctx.today()}"></div>
      <div class="field"><label>Quantidade *</label><input name="qty" type="number" step="any" min="0" required placeholder="0"></div>
      <div class="field"><label>Unidade *</label><select name="unit">${['g', 'kg', 'ml', 'L', 'un'].map((u) => `<option value="${u}">${u}</option>`).join('')}</select></div>
      <div class="field"><label>Preço pago (compra)</label><input name="price" type="number" step="any" min="0" placeholder="0,00"></div>
      <div class="field span2"><label>Observação</label><input name="note" placeholder="Ex.: compra semanal"></div>
    </div>
    <div class="notice info">Na compra, o preço informado atualiza o custo do ingrediente e as receitas passam a usar o novo valor. Pedidos antigos mantêm o custo registrado.</div>`;
}

/* ------------------------------------------------------------------ */
/* Produção                                                            */
/* ------------------------------------------------------------------ */

function renderProduction() {
  const batches = [...(ctx.db.productionBatches || [])].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const recipes = ctx.db.recipes || [];
  const totalUnits = batches.reduce((s, b) => s + ctx.num(b.qty), 0);
  return `<div class="toolbar"><div><h2>Produção</h2><p>Registre os lotes produzidos e dê baixa nas matérias-primas.</p></div>
    <button class="btn primary" data-x-open="production" ${ctx.db.settings?.stockEnabled === false ? 'disabled' : ''}>＋ Novo lote</button></div>
    <div class="grid stats">
      ${ctx.stat('Lotes registrados', String(batches.length), 'Histórico de produção', '♨')}
      ${ctx.stat('Unidades produzidas', totalUnits.toLocaleString('pt-BR'), 'Somatório dos lotes', '🍰')}
    </div>
    <section class="panel"><div class="panel-head"><div><h2>Lotes de produção</h2><div class="panel-sub">Cada lote consome os ingredientes da ficha técnica</div></div></div>
      <div class="table-wrap">${batches.length ? `<table><thead><tr><th>Data</th><th>Receita</th><th>Unidades</th><th>Custo do lote</th><th>Observação</th></tr></thead><tbody>
        ${batches.map((b) => {
          const r = recipes.find((x) => x.id === b.recipeId);
          const cost = r ? ctx.engine.recipeBreakdown(r).unit * ctx.num(b.qty) : 0;
          return `<tr><td>${ctx.fmtDate(b.date)}</td><td><strong>${ctx.esc(r?.name || 'Receita removida')}</strong></td><td>${ctx.num(b.qty).toLocaleString('pt-BR')}</td><td>${ctx.money(cost)}</td><td>${ctx.esc(b.notes || '—')}</td></tr>`;
        }).join('')}</tbody></table>` : ctx.empty('Nenhum lote produzido', 'Registre a produção para baixar as matérias-primas e dar entrada no produto acabado.')}</div>
    </section>`;
}

function productionForm() {
  const recs = (ctx.db.recipes || []).map((r) => ({ value: r.id, label: `${r.name} (rende ${ctx.num(r.yieldQty)} un.)` }));
  return `<div class="form-grid">
      ${ctx.selectField('recipeId', 'Receita *', recs, '', { required: true })}
      <div class="field"><label>Data *</label><input name="date" type="date" required value="${ctx.today()}"></div>
      <div class="field"><label>Unidades produzidas *</label><input name="qty" type="number" step="any" min="0" required placeholder="0"></div>
      <div class="field"><label>Observação</label><input name="notes" placeholder="Opcional"></div>
    </div>
    <div class="notice info">As quantidades de ingredientes são baixadas proporcionalmente ao rendimento da receita.</div>`;
}

/* ------------------------------------------------------------------ */
/* Usuários (administrador)                                            */
/* ------------------------------------------------------------------ */

function renderUsers() {
  if (!isManager(ctx.role)) return ctx.empty('Acesso restrito', 'Apenas administradores e gestores gerenciam usuários.');
  if (!usersLoaded) {
    api.get('/api/users').then((list) => { usersCache = list; usersLoaded = true; ctx.render(); })
      .catch((err) => { usersCache = []; usersLoaded = true; ctx.render(); console.error(err); });
  }
  return `<div class="toolbar"><div><h2>Usuários e permissões</h2><p>Administrador e gestor têm acesso completo; atendente registra vendas e consulta os cadastros.</p></div>
    <button class="btn primary" data-x-open="user">＋ Novo usuário</button></div>
    <section class="panel"><div class="table-wrap"><table><thead><tr><th>Nome</th><th>E-mail</th><th>Perfil</th><th>Situação</th><th></th></tr></thead><tbody>
      ${usersCache.map((u) => `<tr><td><strong>${ctx.esc(u.name)}</strong></td><td>${ctx.esc(u.email)}</td>
        <td><span class="pill ${isManager(u.role) ? 'green' : 'yellow'}">${ROLE_LABEL[u.role] || u.role}</span></td>
        <td>${u.active ? 'Ativo' : 'Desativado'}</td>
        <td class="right">
          <button class="btn small" data-x-edit="user" data-x-id="${u.id}">Editar</button>
          <button class="btn small" data-x-reset="user" data-x-id="${u.id}">Redefinir senha</button>
          ${u.active ? `<button class="btn small danger" data-x-disable="user" data-x-id="${u.id}">Desativar</button>` : ''}
        </td></tr>`).join('')}</tbody></table></div></section>
    <div class="notice info">As permissões são verificadas no servidor: o atendente não consegue alterar cadastros nem configurações, mesmo fora da interface.</div>`;
}

function userForm(u = {}) {
  return `<input type="hidden" name="id" value="${ctx.esc(u.id || '')}">
    <div class="form-grid">
      <div class="field span2"><label>Nome *</label><input name="name" required value="${ctx.esc(u.name || '')}"></div>
      <div class="field span2"><label>E-mail *</label><input name="email" type="email" required value="${ctx.esc(u.email || '')}" ${u.id ? 'readonly' : ''}></div>
      ${u.id ? '' : '<div class="field span2"><label>Senha inicial *</label><input name="password" type="password" required minlength="8" placeholder="Mínimo de 8 caracteres"></div>'}
      ${ctx.selectField('role', 'Perfil', [{ value: 'admin', label: 'Administrador' }, { value: 'gestor', label: 'Gestor' }, { value: 'staff', label: 'Atendente' }], u.role || 'staff', { required: true })}
    </div>`;
}

/* ------------------------------------------------------------------ */
/* Histórico de alterações                                             */
/* ------------------------------------------------------------------ */

function renderAudit() {
  if (!isManager(ctx.role)) return ctx.empty('Acesso restrito', 'Apenas administradores e gestores veem o histórico.');
  const list = ctx.db.auditLog || [];
  return `<div class="toolbar"><div><h2>Histórico de alterações</h2><p>Últimos registros de criação, edição e exclusão feitos no sistema.</p></div></div>
    <section class="panel"><div class="table-wrap">${list.length ? `<table><thead><tr><th>Quando</th><th>Usuário</th><th>Registro</th><th>Ação</th></tr></thead><tbody>
      ${list.map((a) => `<tr><td>${fmtDateTime(a.at)}</td><td>${ctx.esc(a.user || '—')}</td><td>${ctx.esc(ENTITY_LABEL[a.entity] || a.entity)}</td>
        <td><span class="pill ${a.action === 'delete' ? 'red' : a.action === 'create' ? 'green' : 'yellow'}">${a.action === 'delete' ? 'Excluído' : a.action === 'create' ? 'Criado' : a.action === 'import' ? 'Importado' : 'Alterado'}</span></td></tr>`).join('')}
    </tbody></table>` : ctx.empty('Nenhuma alteração registrada', 'As ações aparecerão aqui conforme o uso do sistema.')}</div></section>`;
}

/* ------------------------------------------------------------------ */
/* Eventos                                                             */
/* ------------------------------------------------------------------ */

function onClick(event) {
  const button = event.target.closest('button');
  if (!button) return;
  const d = button.dataset;

  if (d.xToggleStock !== undefined) {
    ctx.db.settings = { ...ctx.db.settings, stockEnabled: !(ctx.db.settings?.stockEnabled !== false) };
    ctx.saveSettings({ stockEnabled: ctx.db.settings.stockEnabled });
    ctx.render();
    return;
  }

  if (d.xOpen) {
    if (d.xOpen === 'supplier') openExtra('Novo fornecedor', supplierForm(), saveSupplier);
    if (d.xOpen === 'stock') openExtra('Movimentar estoque', stockForm(), saveStock);
    if (d.xOpen === 'production') openExtra('Novo lote de produção', productionForm(), saveProduction);
    if (d.xOpen === 'user') openExtra('Novo usuário', userForm(), saveUser);
    return;
  }

  if (d.xEdit === 'supplier') {
    const s = (ctx.db.suppliers || []).find((x) => x.id === d.xId);
    openExtra('Editar fornecedor', supplierForm(s), saveSupplier);
    return;
  }
  if (d.xEdit === 'user') {
    const u = usersCache.find((x) => x.id === d.xId);
    openExtra('Editar usuário', userForm(u), saveUser);
    return;
  }
  if (d.xDelete === 'supplier') {
    const linked = (ctx.db.ingredients || []).filter((i) => i.supplierId === d.xId);
    if (linked.length) { window.alert('Este fornecedor está vinculado a ingredientes. Altere o ingrediente antes de excluir.'); return; }
    if (!window.confirm('Excluir este fornecedor?')) return;
    ctx.remove('suppliers', d.xId);
    return;
  }
  if (d.xDisable === 'user') {
    if (!window.confirm('Desativar o acesso deste usuário?')) return;
    api.patch(`/api/users/${d.xId}`, { active: false })
      .then(() => { usersLoaded = false; ctx.render(); })
      .catch((err) => window.alert(err.message));
    return;
  }
  if (d.xReset === 'user') {
    api.post(`/api/users/${d.xId}/reset-token`)
      .then(({ token }) => window.prompt('Código de redefinição válido por 24 horas. Envie ao usuário:', token))
      .catch((err) => window.alert(err.message));
  }
}

function openExtra(title, html, handler) {
  ctx.openModal(title, html, 'extras');
  submitHandler = handler;
}

async function saveSupplier(form) {
  const d = Object.fromEntries(new FormData(form).entries());
  if (!d.name) throw new Error('Informe o nome do fornecedor');
  ctx.upsert('suppliers', { id: d.id || ctx.uid(), name: d.name, contact: d.contact, phone: d.phone, email: d.email, notes: d.notes });
  ctx.closeModal();
}

async function saveStock(form) {
  const d = Object.fromEntries(new FormData(form).entries());
  const ing = (ctx.db.ingredients || []).find((i) => i.id === d.ingredientId);
  if (!ing) throw new Error('Selecione o ingrediente');
  const qtyBase = baseQty(ing, d.qty, d.unit);
  if (!Number.isFinite(qtyBase) || qtyBase <= 0) throw new Error('Unidade incompatível com o ingrediente');

  const stock = ctx.num(ing.stockQty);
  if (d.movementType === 'purchase') {
    const price = ctx.num(d.price);
    ctx.upsert('ingredients', {
      ...ing,
      purchaseQty: ctx.num(d.qty),
      purchaseUnit: d.unit,
      purchasePrice: price,
      stockQty: stock + qtyBase,
    });
  } else if (d.movementType === 'loss') {
    ctx.upsert('ingredients', { ...ing, stockQty: Math.max(0, stock - qtyBase) });
  } else {
    ctx.upsert('ingredients', { ...ing, stockQty: qtyBase });
  }

  ctx.upsert('stockMovements', {
    id: ctx.uid(),
    date: d.date || ctx.today(),
    type: d.movementType,
    ingredientId: ing.id,
    productId: '',
    qty: d.movementType === 'loss' ? qtyBase : qtyBase,
    unit: ing.baseUnit,
    note: d.note || (d.movementType === 'purchase' ? 'Compra' : d.movementType === 'loss' ? 'Perda' : 'Ajuste'),
  });
  ctx.closeModal();
}

async function saveProduction(form) {
  const d = Object.fromEntries(new FormData(form).entries());
  const recipe = (ctx.db.recipes || []).find((r) => r.id === d.recipeId);
  if (!recipe) throw new Error('Selecione a receita');
  const qty = ctx.num(d.qty);
  if (qty <= 0) throw new Error('Informe a quantidade produzida');
  const yieldQty = ctx.num(recipe.yieldQty);
  if (yieldQty <= 0) throw new Error('A receita precisa ter rendimento informado');

  const factor = qty / yieldQty;
  for (const item of recipe.items || []) {
    const ing = (ctx.db.ingredients || []).find((i) => i.id === item.ingredientId);
    if (!ing) continue;
    const consumed = baseQty(ing, item.qty, item.unit) * factor;
    if (!Number.isFinite(consumed) || consumed <= 0) continue;
    ctx.upsert('ingredients', { ...ing, stockQty: Math.max(0, ctx.num(ing.stockQty) - consumed) });
    ctx.upsert('stockMovements', {
      id: ctx.uid(), date: d.date || ctx.today(), type: 'production',
      ingredientId: ing.id, productId: '', qty: consumed, unit: ing.baseUnit, note: `Produção: ${recipe.name}`,
    });
  }

  const product = (ctx.db.products || []).find((p) => p.recipeId === recipe.id);
  if (product) {
    ctx.upsert('stockMovements', {
      id: ctx.uid(), date: d.date || ctx.today(), type: 'production_in',
      ingredientId: '', productId: product.id, qty, unit: product.unit || 'un', note: `Produção: ${recipe.name}`,
    });
  }

  ctx.upsert('productionBatches', {
    id: ctx.uid(), recipeId: recipe.id, date: d.date || ctx.today(), qty, notes: d.notes || '',
  });
  ctx.closeModal();
}

async function saveUser(form) {
  const d = Object.fromEntries(new FormData(form).entries());
  if (d.id) {
    await api.patch(`/api/users/${d.id}`, { name: d.name, role: d.role });
  } else {
    await api.post('/api/users', { name: d.name, email: d.email, password: d.password, role: d.role });
  }
  usersLoaded = false;
  ctx.closeModal();
  ctx.render();
}

/** Baixa de estoque dos produtos vendidos, chamada quando um pedido novo é salvo. */
export function applySaleStock(orders) {
  if (ctx.db.settings?.stockEnabled === false) return false;
  let changed = false;
  for (const order of orders) {
    for (const item of order.items || []) {
      if (!item.productId) continue;
      ctx.db.stockMovements = ctx.db.stockMovements || [];
      ctx.db.stockMovements.push({
        id: ctx.uid(), date: order.date || ctx.today(), type: 'sale',
        ingredientId: '', productId: item.productId, qty: ctx.num(item.qty), unit: 'un',
        note: `Venda ${order.number || ''}`.trim(),
      });
      changed = true;
    }
  }
  return changed;
}

export const EXTRA_VIEWS = {
  suppliers: { title: 'Fornecedores', subtitle: 'Quem fornece os ingredientes da loja', render: renderSuppliers },
  stock: { title: 'Estoque e produção', subtitle: 'Saldos, compras e perdas', render: renderStock },
  production: { title: 'Produção', subtitle: 'Lotes produzidos e baixa de matérias-primas', render: renderProduction },
  users: { title: 'Usuários', subtitle: 'Perfis de acesso e permissões', render: renderUsers },
  audit: { title: 'Histórico', subtitle: 'Alterações registradas no sistema', render: renderAudit },
};

export function initExtras(context) {
  ctx = context;
  if (!isManager(context.role)) {
    document.querySelectorAll('[data-view="users"],[data-view="audit"]').forEach((b) => b.remove());
  }
  const content = document.querySelector('#content');
  content.addEventListener('click', onClick);
  document.querySelector('#modalForm').addEventListener('submit', (event) => {
    if (ctx.getFormType() !== 'extras' || !submitHandler) return;
    event.preventDefault();
    const handler = submitHandler;
    Promise.resolve(handler(event.currentTarget)).catch((err) => window.alert(err.message));
  });
}
