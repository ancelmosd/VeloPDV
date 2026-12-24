import { api } from '../api.js';
import {
  brl, confirmDialog, esc, fmtDateTime, formatMethods, icon, METHOD_LABELS, openModal, toast
} from '../utils.js';

export async function renderEntities(container, ctx, params = {}) {
  let activeTab = params.tab || 'customers';

  container.innerHTML = `
    <div class="tabs">
      <button class="tab-btn ${activeTab === 'customers' ? 'active' : ''}" data-tab="customers">${icon('users', 16)} Clientes &amp; Crediário</button>
      <button class="tab-btn ${activeTab === 'suppliers' ? 'active' : ''}" data-tab="suppliers">${icon('truck', 16)} Fornecedores</button>
      <button class="tab-btn ${activeTab === 'categories' ? 'active' : ''}" data-tab="categories">${icon('tag', 16)} Categorias</button>
    </div>
    <div id="ent-body"></div>
  `;

  const body = container.querySelector('#ent-body');
  container.querySelectorAll('.tab-btn').forEach(btn => {
    btn.onclick = () => {
      activeTab = btn.dataset.tab;
      container.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
      draw();
    };
  });

  async function draw() {
    if (activeTab === 'customers') return drawCustomers();
    if (activeTab === 'suppliers') return drawSuppliers();
    return drawCategories();
  }

  // ===== CLIENTES =====
  async function drawCustomers() {
    let q = '';
    let rows = [];
    body.innerHTML = `
      <div class="toolbar">
        <div class="search-box">${icon('search', 15)}<input id="c-q" class="input" placeholder="Buscar cliente, CPF ou telefone..." /></div>
        <button class="btn btn-primary btn-sm" id="c-new">${icon('plus', 15)} Novo Cliente</button>
      </div>
      <div class="card"><div class="table-wrap">
        <table class="table">
          <thead><tr><th>Nome</th><th>CPF/CNPJ</th><th>Telefone</th><th class="text-right">Compras</th><th class="text-right">Limite</th><th class="text-right">Saldo Devedor</th><th class="text-right">Ações</th></tr></thead>
          <tbody id="c-tbody"></tbody>
        </table>
      </div></div>
    `;

    const load = async () => {
      rows = await api(`/api/customers${q ? '?q=' + encodeURIComponent(q) : ''}`);
      body.querySelector('#c-tbody').innerHTML = rows.length ? rows.map(c => `
        <tr>
          <td><div class="fw-600">${esc(c.name)}</div>${c.email ? `<div class="text-muted" style="font-size:11.5px">${esc(c.email)}</div>` : ''}</td>
          <td class="mono">${esc(c.cpf_cnpj || '—')}</td>
          <td>${esc(c.phone || '—')}</td>
          <td class="text-right tabular">${c.sales_count} <span class="text-muted" style="font-size:11px">(${brl(c.total_spent)})</span></td>
          <td class="text-right tabular">${c.credit_limit > 0 ? brl(c.credit_limit) : 'Ilimitado'}</td>
          <td class="text-right tabular fw-700 ${c.balance_due > 0 ? 'text-danger' : 'text-success'}">${brl(c.balance_due)}</td>
          <td class="text-right" style="white-space:nowrap">
            ${c.balance_due > 0 ? `<button class="btn btn-success btn-sm" data-pay="${c.id}">Receber</button>` : ''}
            <button class="btn btn-ghost btn-icon btn-sm" data-hist="${c.id}" title="Histórico">${icon('history', 15)}</button>
            <button class="btn btn-ghost btn-icon btn-sm" data-edit="${c.id}" title="Editar">${icon('edit', 15)}</button>
            ${ctx.user.role === 'admin' ? `<button class="btn btn-ghost btn-icon btn-sm text-danger" data-del="${c.id}" title="Excluir">${icon('trash', 15)}</button>` : ''}
          </td>
        </tr>
      `).join('') : `<tr><td colspan="7" class="text-center text-muted" style="padding:32px">Nenhum cliente cadastrado.</td></tr>`;

      body.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openCustModal(rows.find(x => x.id === Number(b.dataset.edit))));
      body.querySelectorAll('[data-pay]').forEach(b => b.onclick = () => openPayDebtModal(rows.find(x => x.id === Number(b.dataset.pay))));
      body.querySelectorAll('[data-hist]').forEach(b => b.onclick = () => openCustHistory(rows.find(x => x.id === Number(b.dataset.hist))));
      body.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
        const c = rows.find(x => x.id === Number(b.dataset.del));
        if (!(await confirmDialog({ title: 'Excluir cliente?', message: `Excluir "${c.name}"?`, confirmText: 'Excluir', danger: true }))) return;
        await api(`/api/customers/${c.id}`, { method: 'DELETE' });
        toast('Cliente excluído.', 'info'); load();
      });
    };

    const openCustModal = (c = null) => {
      openModal({
        title: c ? 'Editar Cliente' : 'Novo Cliente',
        size: 'md',
        bodyHtml: `
          <form id="c-form">
            <div class="field"><label class="label">Nome Completo / Razão Social *</label><input name="name" class="input" required value="${esc(c?.name || '')}" /></div>
            <div class="field-row">
              <div class="field"><label class="label">CPF / CNPJ</label><input name="cpf_cnpj" class="input mono" value="${esc(c?.cpf_cnpj || '')}" /></div>
              <div class="field"><label class="label">Telefone / WhatsApp</label><input name="phone" class="input" value="${esc(c?.phone || '')}" /></div>
            </div>
            <div class="field-row">
              <div class="field"><label class="label">E-mail</label><input name="email" type="email" class="input" value="${esc(c?.email || '')}" /></div>
              <div class="field"><label class="label">Limite de Crediário (R$)</label><input name="credit_limit" type="number" step="0.01" min="0" class="input tabular" value="${c?.credit_limit ?? 0}" /></div>
            </div>
            <div class="field"><label class="label">Endereço</label><input name="address" class="input" value="${esc(c?.address || '')}" /></div>
            <div class="field" style="margin:0"><label class="label">Observações</label><input name="notes" class="input" value="${esc(c?.notes || '')}" /></div>
          </form>
        `,
        footerHtml: `<button class="btn btn-outline" data-modal-close>Cancelar</button><button class="btn btn-primary" id="c-save">Salvar</button>`,
        onMount: (el, close) => {
          el.querySelector('#c-save').onclick = async () => {
            const data = Object.fromEntries(new FormData(el.querySelector('#c-form')).entries());
            try {
              if (c) await api(`/api/customers/${c.id}`, { method: 'PUT', body: data });
              else await api('/api/customers', { method: 'POST', body: data });
              toast('Cliente salvo!', 'success'); close(); load();
            } catch (err) { toast(err.message, 'error'); }
          };
        }
      });
    };

    const openPayDebtModal = (c) => {
      openModal({
        title: `Receber Crediário — ${esc(c.name)}`,
        size: 'sm',
        bodyHtml: `
          <div style="padding:10px 12px;border-radius:8px;background:var(--warning-soft);margin-bottom:14px">Saldo devedor atual: <strong>${brl(c.balance_due)}</strong></div>
          <div class="field"><label class="label">Valor Recebido (R$)</label><input id="pd-amt" type="number" step="0.01" max="${c.balance_due}" class="input input-lg tabular" value="${c.balance_due.toFixed(2)}" /></div>
          <div class="field"><label class="label">Forma de Pagamento</label><select id="pd-method" class="select">${Object.entries(METHOD_LABELS).filter(([k]) => k !== 'crediario').map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
          <div class="field" style="margin:0"><label class="label">Observação</label><input id="pd-notes" class="input" placeholder="Opcional" /></div>
        `,
        footerHtml: `<button class="btn btn-outline" data-modal-close>Cancelar</button><button class="btn btn-success" id="pd-ok">Confirmar Recebimento</button>`,
        onMount: (el, close) => {
          el.querySelector('#pd-ok').onclick = async () => {
            try {
              await api(`/api/customers/${c.id}/pay-debt`, {
                method: 'POST',
                body: { amount: Number(el.querySelector('#pd-amt').value), method: el.querySelector('#pd-method').value, notes: el.querySelector('#pd-notes').value.trim() }
              });
              toast('Pagamento recebido e lançado no caixa!', 'success');
              ctx.setCashRegister(await api('/api/cash-register/current'));
              close(); load();
            } catch (err) { toast(err.message, 'error'); }
          };
        }
      });
    };

    const openCustHistory = async (c) => {
      const h = await api(`/api/customers/${c.id}/history`);
      openModal({
        title: `Histórico — ${esc(c.name)}`,
        size: 'lg',
        bodyHtml: `
          <h4 style="margin:0 0 8px">Compras</h4>
          <table class="table" style="margin-bottom:16px">
            <thead><tr><th>Código</th><th>Data</th><th>Pagamento</th><th class="text-right">Total</th><th>Status</th></tr></thead>
            <tbody>${h.sales.length ? h.sales.map(s => `<tr><td class="mono fw-700">${esc(s.code)}</td><td>${fmtDateTime(s.created_at)}</td><td>${esc(formatMethods(s.methods))}</td><td class="text-right tabular fw-700">${brl(s.total)}</td><td>${s.status}</td></tr>`).join('') : '<tr><td colspan="5" class="text-muted text-center">Sem compras</td></tr>'}</tbody>
          </table>
          <h4 style="margin:0 0 8px">Pagamentos de Crediário</h4>
          <table class="table">
            <thead><tr><th>Data</th><th>Forma</th><th class="text-right">Valor</th></tr></thead>
            <tbody>${h.payments.length ? h.payments.map(p => `<tr><td>${fmtDateTime(p.created_at)}</td><td>${esc(METHOD_LABELS[p.payment_method] || p.payment_method)}</td><td class="text-right tabular text-success fw-700">${brl(p.amount)}</td></tr>`).join('') : '<tr><td colspan="3" class="text-muted text-center">Sem pagamentos registrados</td></tr>'}</tbody>
          </table>
        `,
        footerHtml: `<button class="btn btn-outline" data-modal-close>Fechar</button>`
      });
    };

    body.querySelector('#c-q').oninput = e => { q = e.target.value; load(); };
    body.querySelector('#c-new').onclick = () => openCustModal(null);
    await load();
  }

  // ===== FORNECEDORES =====
  async function drawSuppliers() {
    let q = '';
    let rows = [];
    body.innerHTML = `
      <div class="toolbar">
        <div class="search-box">${icon('search', 15)}<input id="s-q" class="input" placeholder="Buscar fornecedor ou CNPJ..." /></div>
        <button class="btn btn-primary btn-sm" id="s-new">${icon('plus', 15)} Novo Fornecedor</button>
      </div>
      <div class="card"><div class="table-wrap">
        <table class="table">
          <thead><tr><th>Razão Social / Fantasia</th><th>CNPJ</th><th>Contato</th><th>Telefone</th><th class="text-right">Produtos</th><th class="text-right">Ações</th></tr></thead>
          <tbody id="s-tbody"></tbody>
        </table>
      </div></div>
    `;

    const load = async () => {
      rows = await api(`/api/suppliers${q ? '?q=' + encodeURIComponent(q) : ''}`);
      body.querySelector('#s-tbody').innerHTML = rows.length ? rows.map(s => `
        <tr>
          <td><div class="fw-600">${esc(s.name)}</div>${s.trade_name ? `<div class="text-muted" style="font-size:11.5px">${esc(s.trade_name)}</div>` : ''}</td>
          <td class="mono">${esc(s.cnpj || '—')}</td>
          <td>${esc(s.contact_name || '—')}</td>
          <td>${esc(s.phone || '—')}</td>
          <td class="text-right tabular">${s.product_count}</td>
          <td class="text-right">
            <button class="btn btn-ghost btn-icon btn-sm" data-edit="${s.id}">${icon('edit', 15)}</button>
            ${ctx.user.role === 'admin' ? `<button class="btn btn-ghost btn-icon btn-sm text-danger" data-del="${s.id}">${icon('trash', 15)}</button>` : ''}
          </td>
        </tr>
      `).join('') : `<tr><td colspan="6" class="text-center text-muted" style="padding:32px">Nenhum fornecedor cadastrado.</td></tr>`;

      body.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openSupModal(rows.find(x => x.id === Number(b.dataset.edit))));
      body.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
        const s = rows.find(x => x.id === Number(b.dataset.del));
        if (!(await confirmDialog({ title: 'Excluir fornecedor?', message: `Excluir "${s.name}"?`, confirmText: 'Excluir', danger: true }))) return;
        await api(`/api/suppliers/${s.id}`, { method: 'DELETE' });
        toast('Fornecedor excluído.', 'info'); load();
      });
    };

    const openSupModal = (s = null) => {
      openModal({
        title: s ? 'Editar Fornecedor' : 'Novo Fornecedor',
        size: 'md',
        bodyHtml: `
          <form id="s-form">
            <div class="field"><label class="label">Razão Social *</label><input name="name" class="input" required value="${esc(s?.name || '')}" /></div>
            <div class="field-row">
              <div class="field"><label class="label">Nome Fantasia</label><input name="trade_name" class="input" value="${esc(s?.trade_name || '')}" /></div>
              <div class="field"><label class="label">CNPJ</label><input name="cnpj" class="input mono" value="${esc(s?.cnpj || '')}" /></div>
            </div>
            <div class="field-row">
              <div class="field"><label class="label">Contato</label><input name="contact_name" class="input" value="${esc(s?.contact_name || '')}" /></div>
              <div class="field"><label class="label">Telefone</label><input name="phone" class="input" value="${esc(s?.phone || '')}" /></div>
            </div>
            <div class="field"><label class="label">E-mail</label><input name="email" type="email" class="input" value="${esc(s?.email || '')}" /></div>
            <div class="field"><label class="label">Endereço</label><input name="address" class="input" value="${esc(s?.address || '')}" /></div>
            <div class="field" style="margin:0"><label class="label">Observações</label><input name="notes" class="input" value="${esc(s?.notes || '')}" /></div>
          </form>
        `,
        footerHtml: `<button class="btn btn-outline" data-modal-close>Cancelar</button><button class="btn btn-primary" id="s-save">Salvar</button>`,
        onMount: (el, close) => {
          el.querySelector('#s-save').onclick = async () => {
            const data = Object.fromEntries(new FormData(el.querySelector('#s-form')).entries());
            try {
              if (s) await api(`/api/suppliers/${s.id}`, { method: 'PUT', body: data });
              else await api('/api/suppliers', { method: 'POST', body: data });
              toast('Fornecedor salvo!', 'success'); close(); load();
            } catch (err) { toast(err.message, 'error'); }
          };
        }
      });
    };

    body.querySelector('#s-q').oninput = e => { q = e.target.value; load(); };
    body.querySelector('#s-new').onclick = () => openSupModal(null);
    await load();
  }

  // ===== CATEGORIAS =====
  async function drawCategories() {
    let rows = [];
    body.innerHTML = `
      <div class="toolbar">
        <div class="text-muted">Organize produtos com cores para identificação rápida no PDV</div>
        <button class="btn btn-primary btn-sm" id="cat-new">${icon('plus', 15)} Nova Categoria</button>
      </div>
      <div class="grid-3" id="cat-grid"></div>
    `;
    const load = async () => {
      rows = await api('/api/categories');
      body.querySelector('#cat-grid').innerHTML = rows.map(c => `
        <div class="card" style="border-top:4px solid ${esc(c.color)}">
          <div class="card-body">
            <div style="display:flex;justify-content:space-between;align-items:start;margin-bottom:8px">
              <div>
                <div class="fw-700" style="font-size:15px">${esc(c.name)}</div>
                <div class="text-muted" style="font-size:12px">${c.product_count} produto(s)</div>
              </div>
              <div style="display:flex;gap:2px">
                <button class="btn btn-ghost btn-icon btn-sm" data-edit="${c.id}">${icon('edit', 14)}</button>
                ${ctx.user.role === 'admin' ? `<button class="btn btn-ghost btn-icon btn-sm text-danger" data-del="${c.id}">${icon('trash', 14)}</button>` : ''}
              </div>
            </div>
            <div class="text-muted" style="font-size:12.5px">${esc(c.description || 'Sem descrição')}</div>
          </div>
        </div>
      `).join('');
      body.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => openCatModal(rows.find(x => x.id === Number(b.dataset.edit))));
      body.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
        const c = rows.find(x => x.id === Number(b.dataset.del));
        if (!(await confirmDialog({ title: 'Excluir categoria?', message: `Excluir "${c.name}"?`, confirmText: 'Excluir', danger: true }))) return;
        await api(`/api/categories/${c.id}`, { method: 'DELETE' });
        toast('Categoria excluída.', 'info'); load();
      });
    };

    const openCatModal = (c = null) => {
      openModal({
        title: c ? 'Editar Categoria' : 'Nova Categoria',
        size: 'sm',
        bodyHtml: `
          <div class="field"><label class="label">Nome *</label><input id="cat-name" class="input" value="${esc(c?.name || '')}" /></div>
          <div class="field"><label class="label">Cor no PDV</label><input id="cat-color" type="color" class="input" style="height:40px;padding:3px" value="${esc(c?.color || '#2563eb')}" /></div>
          <div class="field" style="margin:0"><label class="label">Descrição</label><input id="cat-desc" class="input" value="${esc(c?.description || '')}" /></div>
        `,
        footerHtml: `<button class="btn btn-outline" data-modal-close>Cancelar</button><button class="btn btn-primary" id="cat-save">Salvar</button>`,
        onMount: (el, close) => {
          el.querySelector('#cat-save').onclick = async () => {
            const payload = { name: el.querySelector('#cat-name').value.trim(), color: el.querySelector('#cat-color').value, description: el.querySelector('#cat-desc').value.trim() };
            try {
              if (c) await api(`/api/categories/${c.id}`, { method: 'PUT', body: payload });
              else await api('/api/categories', { method: 'POST', body: payload });
              toast('Categoria salva!', 'success'); close(); load();
            } catch (err) { toast(err.message, 'error'); }
          };
        }
      });
    };

    body.querySelector('#cat-new').onclick = () => openCatModal(null);
    await load();
  }

  await draw();
}
