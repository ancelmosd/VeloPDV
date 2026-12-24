import { api, getToken, setToken } from './api.js';
import { brl, esc, fmtDateTime, icon, openModal, toast } from './utils.js';
import { renderDashboard } from './views/dashboard.js';
import { renderPdv } from './views/pdv.js';
import { renderProducts } from './views/products.js';
import { renderLabels } from './views/labels.js';
import { renderMovements } from './views/movements.js';
import { renderSales } from './views/sales.js';
import { renderEntities } from './views/entities.js';
import { renderReports } from './views/reports.js';
import { renderSettings } from './views/settings.js';

const ROUTES = [
  { id: 'dashboard', title: 'Dashboard', section: 'Operação', ic: 'dashboard', render: renderDashboard },
  { id: 'pdv', title: 'Frente de Caixa (PDV)', section: 'Operação', ic: 'cart', render: renderPdv },
  { id: 'sales', title: 'Vendas', section: 'Operação', ic: 'receipt', render: renderSales },
  { id: 'products', title: 'Produtos & Estoque', section: 'Gestão', ic: 'box', render: renderProducts },
  { id: 'movements', title: 'Entradas & Saídas', section: 'Gestão', ic: 'swap', render: renderMovements },
  { id: 'labels', title: 'Etiquetas & Código de Barras', section: 'Gestão', ic: 'barcode', render: renderLabels },
  { id: 'entities', title: 'Clientes & Fornecedores', section: 'Cadastros', ic: 'users', render: renderEntities },
  { id: 'reports', title: 'Relatórios', section: 'Análise', ic: 'chart', render: renderReports },
  { id: 'settings', title: 'Configurações & Backup', section: 'Sistema', ic: 'settings', render: renderSettings }
];

const appEl = document.getElementById('app');

const state = {
  user: null,
  settings: {},
  cashRegister: null,
  route: 'pdv',
  lowStockCount: 0,
  cleanup: null
};

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
  localStorage.setItem('velopdv_theme', theme === 'dark' ? 'dark' : 'light');
}

function renderLogin(storeName = 'VeloPDV') {
  appEl.innerHTML = `
    <div class="login-shell">
      <div class="login-hero">
        <div class="login-brand">
          <div class="login-brand-mark">${icon('barcode', 24)}</div>
          <span>VeloPDV</span>
        </div>
        <div>
          <h1>Gestão completa para o balcão, estoque e caixa.</h1>
          <p>Frente de caixa rápida com leitor de código de barras, controle de estoque com Kardex, geração de etiquetas EAN-13/CODE-128, entradas, saídas e relatórios em tempo real.</p>
          <div class="login-features">
            <div class="login-feat">${icon('cart', 18)} PDV com split payment</div>
            <div class="login-feat">${icon('barcode', 18)} Etiquetas A4 e Térmica</div>
            <div class="login-feat">${icon('swap', 18)} Entradas, Saídas &amp; NF</div>
            <div class="login-feat">${icon('chart', 18)} Curva ABC &amp; Lucratividade</div>
          </div>
        </div>
        <div style="font-size:12.5px;opacity:0.75">Banco de dados SQLite local • Funciona 100% offline</div>
      </div>

      <div class="login-panel">
        <div class="login-card">
          <h2>Entrar no sistema</h2>
          <div class="subtitle">${esc(storeName)}</div>
          <form id="login-form">
            <div class="field">
              <label class="label">Usuário</label>
              <input id="login-user" class="input input-lg" value="admin" placeholder="admin" required autocomplete="username" />
            </div>
            <div class="field">
              <label class="label">Senha</label>
              <input id="login-pass" type="password" class="input input-lg" placeholder="••••••" required autocomplete="current-password" />
            </div>
            <button type="submit" class="btn btn-primary btn-lg btn-block" id="login-btn">Acessar PDV</button>
          </form>
          <div class="login-hint">
            <div><strong>Administrador:</strong> <span class="mono">admin</span> / <span class="mono">admin123</span></div>
            <div style="margin-top:3px"><strong>Operador de Caixa:</strong> <span class="mono">caixa</span> / <span class="mono">1234</span></div>
          </div>
        </div>
      </div>
    </div>
  `;

  setTimeout(() => document.getElementById('login-pass')?.focus(), 50);
  document.getElementById('login-form').onsubmit = async (e) => {
    e.preventDefault();
    const btn = document.getElementById('login-btn');
    btn.disabled = true;
    btn.textContent = 'Entrando...';
    try {
      const res = await api('/api/auth/login', {
        method: 'POST',
        body: {
          username: document.getElementById('login-user').value.trim(),
          password: document.getElementById('login-pass').value
        }
      });
      setToken(res.token);
      await bootAuthenticated('dashboard');
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
      btn.textContent = 'Acessar PDV';
    }
  };
}

function updateCashPill() {
  const pill = document.getElementById('topbar-cash-pill');
  if (!pill) return;
  if (state.cashRegister) {
    pill.className = 'cash-pill open';
    pill.innerHTML = `<span class="cash-dot"></span><span>Caixa Aberto • <strong class="tabular">${brl(state.cashRegister.expected_cash_live)}</strong></span>`;
  } else {
    pill.className = 'cash-pill';
    pill.innerHTML = `<span class="cash-dot"></span><span>Caixa Fechado</span>`;
  }
}

function updateLowStockBadge(count) {
  state.lowStockCount = count;
  const el = document.getElementById('nav-low-badge');
  if (el) {
    el.textContent = count;
    el.style.display = count > 0 ? 'inline-block' : 'none';
  }
}

function openCashMovementModal(type, onDone = null) {
  const isSup = type === 'suprimento';
  openModal({
    title: isSup ? 'Suprimento de Caixa (Entrada)' : 'Sangria de Caixa (Retirada)',
    size: 'sm',
    bodyHtml: `
      <div class="field"><label class="label">Valor (R$) *</label><input id="cm-amt" type="number" step="0.01" min="0" class="input input-lg tabular" /></div>
      <div class="field" style="margin:0"><label class="label">Motivo / Descrição</label><input id="cm-desc" class="input" placeholder="${isSup ? 'Ex: Reforço de troco' : 'Ex: Retirada para cofre / banco'}" /></div>
    `,
    footerHtml: `<button class="btn btn-outline" data-modal-close>Cancelar</button><button class="btn ${isSup ? 'btn-success' : 'btn-danger'}" id="cm-ok">Confirmar</button>`,
    onMount: (el, close) => {
      setTimeout(() => el.querySelector('#cm-amt').focus(), 30);
      el.querySelector('#cm-ok').onclick = async () => {
        try {
          const reg = await api('/api/cash-register/movement', {
            method: 'POST',
            body: { type, amount: Number(el.querySelector('#cm-amt').value), description: el.querySelector('#cm-desc').value.trim() }
          });
          state.cashRegister = reg;
          updateCashPill();
          toast(isSup ? 'Suprimento registrado!' : 'Sangria registrada!', 'success');
          close();
          if (onDone) onDone();
        } catch (err) { toast(err.message, 'error'); }
      };
    }
  });
}

async function openCashModal(onDone = null) {
  const current = await api('/api/cash-register/current');
  state.cashRegister = current;
  updateCashPill();

  if (!current) {
    openModal({
      title: 'Abrir Caixa',
      size: 'sm',
      bodyHtml: `
        <p class="text-muted" style="margin-top:0;font-size:13px">Informe o valor inicial em dinheiro (fundo de troco) presente na gaveta.</p>
        <div class="field"><label class="label">Fundo de Troco (R$)</label><input id="oc-amt" type="number" step="0.01" min="0" class="input input-lg tabular" value="200.00" /></div>
        <div class="field" style="margin:0"><label class="label">Observações</label><input id="oc-notes" class="input" placeholder="Opcional" /></div>
      `,
      footerHtml: `<button class="btn btn-outline" data-modal-close>Cancelar</button><button class="btn btn-success" id="oc-ok">${icon('wallet', 15)} Abrir Caixa</button>`,
      onMount: (el, close) => {
        setTimeout(() => { const i = el.querySelector('#oc-amt'); i.focus(); i.select(); }, 30);
        el.querySelector('#oc-ok').onclick = async () => {
          try {
            state.cashRegister = await api('/api/cash-register/open', {
              method: 'POST',
              body: { opening_amount: Number(el.querySelector('#oc-amt').value), notes: el.querySelector('#oc-notes').value.trim() }
            });
            updateCashPill();
            toast('Caixa aberto com sucesso!', 'success');
            close();
            if (onDone) onDone();
          } catch (err) { toast(err.message, 'error'); }
        };
      }
    });
    return;
  }

  const m = current.by_method || {};
  openModal({
    title: `Gerenciar Caixa Aberto (#${current.id})`,
    size: 'md',
    bodyHtml: `
      <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">Aberto por <strong>${esc(current.user_name)}</strong> em ${fmtDateTime(current.opened_at)}</div>
      <div class="field-row" style="margin-bottom:14px">
        <div class="card" style="padding:12px"><div class="label">Fundo de Troco</div><div class="fw-700 tabular" style="font-size:18px">${brl(current.opening_amount)}</div></div>
        <div class="card" style="padding:12px"><div class="label">Esperado em Dinheiro</div><div class="fw-700 tabular text-success" style="font-size:18px">${brl(current.expected_cash_live)}</div></div>
      </div>
      <div style="border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:14px;font-size:13px">
        <div style="display:flex;justify-content:space-between;padding:3px 0"><span>Dinheiro</span><strong class="tabular">${brl(m.dinheiro)}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:3px 0"><span>PIX</span><strong class="tabular">${brl(m.pix)}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:3px 0"><span>Cartão de Débito</span><strong class="tabular">${brl(m.debito)}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:3px 0"><span>Cartão de Crédito</span><strong class="tabular">${brl(m.credito)}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:3px 0"><span>Crediário / Fiado</span><strong class="tabular">${brl(m.crediario)}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:3px 0;color:var(--success)"><span>+ Suprimentos</span><strong class="tabular">${brl(current.suprimentos)}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:3px 0;color:var(--danger)"><span>− Sangrias</span><strong class="tabular">${brl(current.sangrias)}</strong></div>
        <div style="display:flex;justify-content:space-between;padding:6px 0 0;border-top:1px dashed var(--border);margin-top:4px;font-size:15px"><strong>Total de Vendas (${current.sales_count})</strong><strong class="tabular text-primary">${brl(current.sales_total)}</strong></div>
      </div>
      <div style="display:flex;gap:8px;margin-bottom:14px">
        <button type="button" class="btn btn-outline btn-sm" id="cm-go-sup" style="flex:1">${icon('arrowUp', 14)} Suprimento</button>
        <button type="button" class="btn btn-outline btn-sm" id="cm-go-san" style="flex:1">${icon('arrowDown', 14)} Sangria</button>
      </div>
      <div class="field-row">
        <div class="field" style="margin:0"><label class="label">Dinheiro Contado na Gaveta (R$)</label><input id="cc-counted" type="number" step="0.01" class="input input-lg tabular" value="${current.expected_cash_live.toFixed(2)}" /></div>
        <div class="field" style="margin:0"><label class="label">Diferença (Quebra / Sobra)</label><div id="cc-diff" class="input input-lg tabular fw-700" style="background:var(--surface-2)">R$ 0,00</div></div>
      </div>
      <div class="field" style="margin:10px 0 0"><label class="label">Observações de Fechamento</label><input id="cc-notes" class="input" placeholder="Opcional" /></div>
    `,
    footerHtml: `<button class="btn btn-outline" data-modal-close>Manter Aberto</button><button class="btn btn-danger" id="cc-close-btn">Fechar Caixa</button>`,
    onMount: (el, close) => {
      const cnt = el.querySelector('#cc-counted');
      const diffEl = el.querySelector('#cc-diff');
      const calc = () => {
        const d = Math.round(((Number(cnt.value) || 0) - current.expected_cash_live) * 100) / 100;
        diffEl.textContent = brl(d);
        diffEl.style.color = d < 0 ? 'var(--danger)' : d > 0 ? 'var(--success)' : 'var(--text)';
      };
      cnt.oninput = calc; calc();
      el.querySelector('#cm-go-sup').onclick = () => { close(); openCashMovementModal('suprimento', onDone); };
      el.querySelector('#cm-go-san').onclick = () => { close(); openCashMovementModal('sangria', onDone); };
      el.querySelector('#cc-close-btn').onclick = async () => {
        try {
          await api('/api/cash-register/close', {
            method: 'POST',
            body: { counted_cash: Number(cnt.value), notes: el.querySelector('#cc-notes').value.trim() }
          });
          state.cashRegister = null;
          updateCashPill();
          toast('Caixa fechado com sucesso!', 'success');
          close();
          if (onDone) onDone();
        } catch (err) { toast(err.message, 'error'); }
      };
    }
  });
}

function renderShell() {
  const sections = [];
  for (const r of ROUTES) {
    let sec = sections.find(s => s.name === r.section);
    if (!sec) { sec = { name: r.section, items: [] }; sections.push(sec); }
    sec.items.push(r);
  }

  const initials = (state.user?.name || 'U').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';

  appEl.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar" id="sidebar">
        <div class="sidebar-header">
          <div class="brand-badge">${icon('barcode', 20)}</div>
          <div style="min-width:0">
            <div class="brand-name">VeloPDV</div>
            <div class="brand-sub" id="sidebar-store-name">${esc(state.settings.store_name || 'Sistema PDV')}</div>
          </div>
        </div>
        <nav class="sidebar-nav">
          ${sections.map(sec => `
            <div class="nav-section">${sec.name}</div>
            ${sec.items.map(r => `
              <button class="nav-item ${state.route === r.id ? 'active' : ''}" data-route="${r.id}">
                ${icon(r.ic, 18)}
                <span>${r.title.replace(' (PDV)', '')}</span>
                ${r.id === 'products' ? `<span class="nav-badge" id="nav-low-badge" style="display:none">0</span>` : ''}
              </button>
            `).join('')}
          `).join('')}
        </nav>
        <div class="sidebar-footer">
          <div class="user-chip">
            <div class="user-avatar">${initials}</div>
            <div class="user-info">
              <div class="user-name">${esc(state.user.name)}</div>
              <div class="user-role">${state.user.role === 'admin' ? 'Administrador' : 'Operador'}</div>
            </div>
            <button class="btn btn-ghost btn-icon btn-sm" id="btn-logout" title="Sair" style="color:#94a3b8">${icon('logout', 16)}</button>
          </div>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-left">
            <button class="btn btn-ghost btn-icon menu-toggle" id="btn-menu">${icon('menu', 20)}</button>
            <h1 class="topbar-title" id="topbar-title">Dashboard</h1>
          </div>
          <div class="topbar-right">
            <button class="cash-pill" id="topbar-cash-pill" title="Abrir, fechar, sangria ou suprimento"></button>
            <button class="btn btn-ghost btn-icon" id="btn-theme" title="Alternar tema claro/escuro">${icon(isDark ? 'sun' : 'moon', 18)}</button>
            <button class="btn btn-primary btn-sm" id="topbar-go-pdv">${icon('cart', 15)} <span>PDV</span></button>
          </div>
        </header>
        <main class="content" id="view-container"></main>
      </div>
    </div>
  `;

  document.getElementById('btn-menu').onclick = () => document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('topbar-cash-pill').onclick = () => openCashModal();
  document.getElementById('topbar-go-pdv').onclick = () => navigate('pdv');
  document.getElementById('btn-theme').onclick = () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    document.getElementById('btn-theme').innerHTML = icon(next === 'dark' ? 'sun' : 'moon', 18);
  };
  document.getElementById('btn-logout').onclick = async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
    setToken('');
    state.user = null;
    if (state.cleanup) { state.cleanup(); state.cleanup = null; }
    renderLogin(state.settings.store_name || 'VeloPDV');
  };

  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.onclick = () => {
      document.getElementById('sidebar').classList.remove('open');
      navigate(btn.dataset.route);
    };
  });

  updateCashPill();
}

async function navigate(routeId, params = {}) {
  const route = ROUTES.find(r => r.id === routeId) || ROUTES[0];
  if (state.cleanup) {
    try { state.cleanup(); } catch {}
    state.cleanup = null;
  }
  state.route = route.id;
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.route === route.id));
  document.getElementById('topbar-title').textContent = route.title;
  document.getElementById('topbar-go-pdv').style.display = route.id === 'pdv' ? 'none' : 'inline-flex';

  const container = document.getElementById('view-container');
  container.classList.toggle('pdv-mode', route.id === 'pdv');
  container.innerHTML = '';

  const ctx = {
    user: state.user,
    settings: state.settings,
    get cashRegister() { return state.cashRegister; },
    setCashRegister: (reg) => { state.cashRegister = reg; updateCashPill(); },
    setSettings: (s) => {
      state.settings = s;
      const el = document.getElementById('sidebar-store-name');
      if (el) el.textContent = s.store_name || 'Sistema PDV';
    },
    setLowStockBadge: updateLowStockBadge,
    navigate,
    openCashModal,
    openCashMovementModal
  };

  try {
    const cleanup = await route.render(container, ctx, params);
    if (typeof cleanup === 'function') state.cleanup = cleanup;
  } catch (err) {
    console.error(err);
    toast(err.message || 'Erro ao carregar tela.', 'error');
    container.innerHTML = `<div class="empty-state">${icon('alert', 40)}<h4>Erro ao carregar módulo</h4><p>${esc(err.message)}</p></div>`;
  }
}

async function bootAuthenticated(defaultRoute = 'dashboard') {
  const me = await api('/api/auth/me');
  state.user = me.user;
  state.settings = me.settings || {};
  state.cashRegister = me.cash_register;
  const savedTheme = localStorage.getItem('velopdv_theme') || state.settings.theme || 'light';
  applyTheme(savedTheme);
  renderShell();
  await navigate(defaultRoute);
}

window.addEventListener('velopdv:unauthorized', () => {
  state.user = null;
  renderLogin(state.settings.store_name || 'VeloPDV');
});

async function init() {
  applyTheme(localStorage.getItem('velopdv_theme') || 'light');
  if (getToken()) {
    try {
      await bootAuthenticated('dashboard');
      return;
    } catch {
      setToken('');
    }
  }
  try {
    const pub = await api('/api/auth/public-info');
    renderLogin(pub.store_name || 'VeloPDV');
  } catch {
    renderLogin('VeloPDV');
  }
}

init();
