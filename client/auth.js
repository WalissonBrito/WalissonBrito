import { api } from './api.js';

const ROLE_LABEL = { admin: 'Administrador', gestor: 'Gestor', staff: 'Atendente' };

function el(html) {
  const wrap = document.createElement('div');
  wrap.innerHTML = html.trim();
  return wrap.firstElementChild;
}

/** Garante uma sessão ativa. Mostra a tela de acesso quando necessário. */
export async function ensureSession() {
  const status = await api.get('/api/auth/status');
  if (status.user) return status.user;
  return showGate(status.needsBootstrap);
}

function showGate(needsBootstrap) {
  return new Promise((resolve) => {
    const gate = el(`
      <div id="authGate" style="position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;
        background:radial-gradient(120% 120% at 20% 0%, #3a3532 0%, #241f1d 60%, #1b1817 100%);padding:22px;overflow:auto">
        <div class="panel" style="width:100%;max-width:420px;padding:26px;box-shadow:0 24px 60px rgba(0,0,0,.35)">
          <div style="display:flex;align-items:center;gap:12px;margin-bottom:20px">
            <div class="brand-mark" style="background:var(--brand);color:#fff">🍰</div>
            <div>
              <strong style="display:block;font-size:16px">Doces e Salgados</strong>
              <span style="color:var(--muted);font-size:12px">Gestão da loja</span>
            </div>
          </div>
          <h2 style="margin:0 0 6px;font-size:19px">${needsBootstrap ? 'Criar acesso do administrador' : 'Acessar o sistema'}</h2>
          <p style="margin:0 0 18px;color:var(--muted);font-size:13px;line-height:1.5">
            ${needsBootstrap
              ? 'Este é o primeiro acesso. Crie o usuário administrador da loja.'
              : 'Seus dados ficam salvos no servidor e sincronizam entre dispositivos.'}
          </p>
          <form id="authForm" class="form-grid" style="grid-template-columns:1fr;gap:12px" novalidate>
            ${needsBootstrap ? '<div class="field"><label for="authName">Nome *</label><input id="authName" name="name" required autocomplete="name" placeholder="Seu nome"></div>' : ''}
            <div class="field"><label for="authEmail">E-mail *</label><input id="authEmail" name="email" type="email" required autocomplete="username" placeholder="voce@loja.com"></div>
            <div class="field"><label for="authPassword">Senha *</label><input id="authPassword" name="password" type="password" required autocomplete="${needsBootstrap ? 'new-password' : 'current-password'}" placeholder="Mínimo de 8 caracteres"></div>
            <div id="authError" class="notice" style="display:none;color:var(--danger,#b3261e)"></div>
            <button class="btn primary" type="submit" id="authSubmit" style="width:100%;justify-content:center">
              ${needsBootstrap ? 'Criar administrador' : 'Entrar'}
            </button>
          </form>
          <p style="margin:16px 0 0;color:var(--muted);font-size:11.5px;line-height:1.5">
            Esqueceu a senha? Peça a um administrador para gerar um código de redefinição.
          </p>
        </div>
      </div>
    `);
    document.body.appendChild(gate);

    const form = gate.querySelector('#authForm');
    const error = gate.querySelector('#authError');
    const submit = gate.querySelector('#authSubmit');

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      error.style.display = 'none';
      submit.disabled = true;
      const data = Object.fromEntries(new FormData(form).entries());
      try {
        const path = needsBootstrap ? '/api/auth/bootstrap' : '/api/auth/login';
        const result = await api.post(path, data);
        gate.remove();
        resolve(result.user);
      } catch (err) {
        error.textContent = err.message;
        error.style.display = 'block';
        submit.disabled = false;
      }
    });

    gate.querySelector('#authEmail')?.focus();
  });
}

/** Mostra quem está logado no rodapé do menu lateral e permite sair. */
export function mountUser(user) {
  const sidebar = document.querySelector('.sidebar');
  if (!sidebar) return;
  const block = el(`
    <div class="side-note" id="userBlock" style="margin-top:10px">
      <strong>${user.name}</strong>
      ${ROLE_LABEL[user.role] || user.role}
      <div style="display:flex;gap:8px;margin-top:10px">
        <button class="btn small" id="changePasswordBtn" style="flex:1">Alterar senha</button>
        <button class="btn small danger" id="logoutBtn" style="flex:1">Sair</button>
      </div>
    </div>
  `);
  sidebar.appendChild(block);

  block.querySelector('#logoutBtn').addEventListener('click', async () => {
    await api.post('/api/auth/logout');
    window.location.reload();
  });
  block.querySelector('#changePasswordBtn').addEventListener('click', () => openPasswordDialog());
}

function openPasswordDialog() {
  const overlay = el(`
    <div style="position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;background:rgba(20,18,17,.55);padding:20px">
      <div class="panel" style="width:100%;max-width:380px;padding:22px">
        <h2 style="margin:0 0 14px;font-size:17px">Alterar minha senha</h2>
        <form class="form-grid" style="grid-template-columns:1fr;gap:12px" id="pwForm">
          <div class="field"><label for="pwCurrent">Senha atual *</label><input id="pwCurrent" name="current" type="password" required autocomplete="current-password"></div>
          <div class="field"><label for="pwNext">Nova senha *</label><input id="pwNext" name="next" type="password" required minlength="8" autocomplete="new-password"></div>
          <div id="pwError" class="notice" style="display:none"></div>
          <div style="display:flex;gap:10px;justify-content:flex-end">
            <button type="button" class="btn" id="pwCancel">Cancelar</button>
            <button type="submit" class="btn primary">Salvar</button>
          </div>
        </form>
      </div>
    </div>
  `);
  document.body.appendChild(overlay);
  const form = overlay.querySelector('#pwForm');
  const error = overlay.querySelector('#pwError');
  overlay.querySelector('#pwCancel').addEventListener('click', () => overlay.remove());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      await api.post('/api/auth/password', Object.fromEntries(new FormData(form).entries()));
      overlay.remove();
      window.alert('Senha alterada com sucesso.');
    } catch (err) {
      error.textContent = err.message;
      error.style.display = 'block';
    }
  });
  overlay.querySelector('#pwCurrent').focus();
}
