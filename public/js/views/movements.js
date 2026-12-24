import { api } from '../api.js';
import {
  brl, confirmDialog, daysAgoIso, esc, exportCsv, fmtDate, fmtDateTime, icon, METHOD_LABELS, MOV_TYPE_LABELS, num, openModal, toast, todayIso
} from '../utils.js';
import { openCameraScanner } from '../scanner.js';

export async function renderMovements(container, ctx, params = {}) {
  let activeTab = params.tab || 'new-entry';
  const [products, suppliers, customers] = await Promise.all([
    api('/api/products'), api('/api/suppliers'), api('/api/customers')
  ]);

  container.innerHTML = `
    <div class="tabs">
      <button class="tab-btn ${activeTab === 'new-entry' ? 'active' : ''}" data-tab="new-entry">${icon('arrowUp', 16)} Nova Entrada / Saída de Estoque</button>
      <button class="tab-btn ${activeTab === 'stock-hist' ? 'active' : ''}" data-tab="stock-hist">${icon('history', 16)} Histórico de Estoque</button>
      <button class="tab-btn ${activeTab === 'finance' ? 'active' : ''}" data-tab="finance">${icon('dollar', 16)} Financeiro (Entradas &amp; Saídas)</button>
      <button class="tab-btn ${activeTab === 'cash' ? 'active' : ''}" data-tab="cash">${icon('wallet', 16)} Sessões de Caixa</button>
    </div>
    <div id="mov-tab-body"></div>
  `;

  const body = container.querySelector('#mov-tab-body');
  container.querySelectorAll('.tab-btn').forEach(btn => {
    btn.onclick = () => {
      activeTab = btn.dataset.tab;
      container.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b === btn));
      drawTab();
    };
  });

  async function drawTab() {
    if (activeTab === 'new-entry') return drawBatchForm();
    if (activeTab === 'stock-hist') return drawStockHistory();
    if (activeTab === 'finance') return drawFinance();
    if (activeTab === 'cash') return drawCashSessions();
  }

  // ===== TAB 1: LANÇAMENTO EM LOTE DE ENTRADA / SAÍDA =====
  function drawBatchForm() {
    let type = 'entrada';
    let lines = [];

    body.innerHTML = `
      <div class="grid-1-2">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Dados da Movimentação</h3></div>
          <div class="card-body">
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px;margin-bottom:14px">
              <button type="button" class="btn btn-sm btn-success" data-btype="entrada">${icon('arrowUp', 14)} Entrada</button>
              <button type="button" class="btn btn-sm btn-outline" data-btype="saida">${icon('arrowDown', 14)} Saída</button>
              <button type="button" class="btn btn-sm btn-outline" data-btype="ajuste">${icon('refresh', 14)} Ajuste</button>
            </div>

            <div class="field">
              <label class="label">Motivo</label>
              <select id="bf-reason" class="select">
                <option>Compra de Mercadoria</option>
                <option>Reposição de Estoque</option>
                <option>Devolução de Cliente</option>
                <option>Bonificação</option>
              </select>
            </div>
            <div class="field-row">
              <div class="field">
                <label class="label">Fornecedor</label>
                <select id="bf-supplier" class="select">
                  <option value="">Opcional</option>
                  ${suppliers.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}
                </select>
              </div>
              <div class="field">
                <label class="label">Nº NF / Documento</label>
                <input id="bf-doc" class="input mono" placeholder="Ex: 001234" />
              </div>
            </div>

            <div id="bf-entry-opts">
              <div class="field">
                <label class="label">Atualização do Preço de Custo</label>
                <select id="bf-cost-mode" class="select">
                  <option value="weighted">Recalcular custo médio ponderado</option>
                  <option value="replace">Substituir pelo novo custo</option>
                  <option value="none">Manter custo atual</option>
                </select>
              </div>
              <div style="padding:10px;border:1px solid var(--border);border-radius:8px;background:var(--surface-2);margin-bottom:14px">
                <label class="checkbox-label"><input type="checkbox" id="bf-create-fin" checked /> Lançar no Financeiro (Contas a Pagar / Saída)</label>
                <div id="bf-fin-fields" class="field-row" style="margin-top:10px">
                  <div class="field" style="margin:0">
                    <label class="label">Status</label>
                    <select id="bf-fin-status" class="select"><option value="pendente">Pendente (A pagar)</option><option value="pago">Pago agora</option></select>
                  </div>
                  <div class="field" style="margin:0">
                    <label class="label">Vencimento</label>
                    <input id="bf-fin-due" type="date" class="input" value="${todayIso()}" />
                  </div>
                </div>
              </div>
            </div>

            <div class="field" style="margin:0">
              <label class="label">Observações</label>
              <textarea id="bf-notes" class="textarea" rows="2" placeholder="Informações adicionais..."></textarea>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Itens da Movimentação</h3>
            <span class="badge badge-primary tabular" id="bf-total-badge">Total: R$ 0,00</span>
          </div>
          <div class="card-body">
            <div class="field">
              <label class="label">Adicionar produto (bipe código de barras ou busque pelo nome)</label>
              <div class="input-group">
                <input id="bf-prod-search" class="input" placeholder="Digite nome, SKU ou código de barras..." list="bf-prod-datalist" />
                <datalist id="bf-prod-datalist">
                  ${products.map(p => `<option value="${esc(p.barcode || p.sku)} — ${esc(p.name)}"></option>`).join('')}
                </datalist>
                <button type="button" class="btn btn-outline" id="bf-cam-btn" title="Bipar pela câmera do celular">${icon('camera', 16)}</button>
                <button type="button" class="btn btn-primary" id="bf-add-btn">${icon('plus', 15)} Adicionar</button>
              </div>
            </div>

            <div class="table-wrap" style="border:1px solid var(--border);border-radius:8px;margin-bottom:14px">
              <table class="table">
                <thead><tr><th>Produto</th><th class="text-right">Atual</th><th style="width:105px" class="text-right">Qtd.</th><th style="width:115px" class="text-right">Custo Unit.</th><th class="text-right">Subtotal</th><th></th></tr></thead>
                <tbody id="bf-lines"></tbody>
              </table>
            </div>

            <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn btn-outline" id="bf-clear-btn">Limpar Itens</button>
              <button type="button" class="btn btn-success btn-lg" id="bf-save-btn">${icon('check', 18)} Registrar Movimentação</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const reasonSel = body.querySelector('#bf-reason');
    const entryOpts = body.querySelector('#bf-entry-opts');
    const finCheck = body.querySelector('#bf-create-fin');
    const finFields = body.querySelector('#bf-fin-fields');
    finCheck.onchange = () => { finFields.style.display = finCheck.checked ? 'grid' : 'none'; };

    const reasonOptions = {
      entrada: ['Compra de Mercadoria', 'Reposição de Estoque', 'Devolução de Cliente', 'Bonificação'],
      saida: ['Perda / Avaria', 'Produto Vencido', 'Uso Interno', 'Devolução ao Fornecedor', 'Doação'],
      ajuste: ['Contagem de Inventário', 'Correção de Divergência']
    };

    body.querySelectorAll('[data-btype]').forEach(btn => btn.onclick = () => {
      type = btn.dataset.btype;
      body.querySelectorAll('[data-btype]').forEach(b => {
        const active = b.dataset.btype === type;
        b.className = `btn btn-sm ${active ? (type === 'entrada' ? 'btn-success' : type === 'saida' ? 'btn-danger' : 'btn-primary') : 'btn-outline'}`;
      });
      reasonSel.innerHTML = reasonOptions[type].map(r => `<option>${r}</option>`).join('');
      entryOpts.style.display = type === 'entrada' ? 'block' : 'none';
      renderLines();
    });

    function renderLines() {
      const total = lines.reduce((s, l) => s + (l.quantity * l.unit_cost), 0);
      body.querySelector('#bf-total-badge').textContent = `Total: ${brl(total)}`;
      const tbody = body.querySelector('#bf-lines');
      if (!lines.length) {
        tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding:26px">Adicione produtos acima para lançar a ${type}.</td></tr>`;
        return;
      }
      tbody.innerHTML = lines.map((l, i) => `
        <tr>
          <td><div class="fw-600">${esc(l.product.name)}</div><div class="text-muted mono" style="font-size:11px">${esc(l.product.barcode || '')}</div></td>
          <td class="text-right tabular text-muted">${num(l.product.stock)} ${esc(l.product.unit)}</td>
          <td><input type="number" step="any" min="0.001" class="input tabular text-right" data-lqty="${i}" value="${l.quantity}" style="padding:6px 8px" /></td>
          <td><input type="number" step="0.01" min="0" class="input tabular text-right" data-lcost="${i}" value="${l.unit_cost}" style="padding:6px 8px" /></td>
          <td class="text-right tabular fw-700">${brl(l.quantity * l.unit_cost)}</td>
          <td class="text-right"><button class="btn btn-ghost btn-icon btn-sm text-danger" data-lrm="${i}">${icon('x', 14)}</button></td>
        </tr>
      `).join('');

      tbody.querySelectorAll('[data-lqty]').forEach(inp => inp.onchange = () => {
        lines[Number(inp.dataset.lqty)].quantity = Math.max(0.001, Number(inp.value) || 1);
        renderLines();
      });
      tbody.querySelectorAll('[data-lcost]').forEach(inp => inp.onchange = () => {
        lines[Number(inp.dataset.lcost)].unit_cost = Math.max(0, Number(inp.value) || 0);
        renderLines();
      });
      tbody.querySelectorAll('[data-lrm]').forEach(b => b.onclick = () => {
        lines.splice(Number(b.dataset.lrm), 1);
        renderLines();
      });
    }

    const addFromSearch = () => {
      const raw = body.querySelector('#bf-prod-search').value.trim();
      if (!raw) return;
      const key = raw.split(' — ')[0].trim().toLowerCase();
      const prod = products.find(p =>
        (p.barcode && p.barcode.toLowerCase() === key) ||
        (p.sku && p.sku.toLowerCase() === key) ||
        p.name.toLowerCase().includes(raw.toLowerCase())
      );
      if (!prod) return toast('Produto não encontrado.', 'warning');
      const existing = lines.find(l => l.product.id === prod.id);
      if (existing) existing.quantity += 1;
      else lines.push({ product: prod, quantity: 1, unit_cost: prod.cost_price });
      body.querySelector('#bf-prod-search').value = '';
      renderLines();
    };

    body.querySelector('#bf-add-btn').onclick = addFromSearch;
    body.querySelector('#bf-cam-btn').onclick = () => {
      openCameraScanner({
        title: `Leitor de ${type === 'entrada' ? 'Entrada' : type === 'saida' ? 'Saída' : 'Ajuste'}`,
        continuous: true,
        onScan: (code) => {
          const clean = code.trim().toLowerCase();
          const prod = products.find(p =>
            (p.barcode && p.barcode.toLowerCase() === clean) ||
            (p.sku && p.sku.toLowerCase() === clean)
          );
          if (!prod) {
            toast(`Produto não encontrado: ${code}`, 'warning', 2000);
            return 'Não encontrado';
          }
          const existing = lines.find(l => l.product.id === prod.id);
          if (existing) existing.quantity += 1;
          else lines.push({ product: prod, quantity: 1, unit_cost: prod.cost_price });
          renderLines();
          toast(`+1 ${prod.name}`, 'success', 1400);
          return `${prod.name} (qtd: ${existing ? existing.quantity : 1})`;
        }
      });
    };
    body.querySelector('#bf-prod-search').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); addFromSearch(); } };
    body.querySelector('#bf-clear-btn').onclick = () => { lines = []; renderLines(); };

    body.querySelector('#bf-save-btn').onclick = async () => {
      if (!lines.length) return toast('Adicione pelo menos um produto.', 'warning');
      try {
        const res = await api('/api/stock/batch', {
          method: 'POST',
          body: {
            type,
            reason: reasonSel.value,
            supplier_id: body.querySelector('#bf-supplier').value || null,
            document_ref: body.querySelector('#bf-doc').value.trim(),
            update_cost_mode: body.querySelector('#bf-cost-mode').value,
            create_financial: type === 'entrada' && finCheck.checked,
            financial_status: body.querySelector('#bf-fin-status').value,
            due_date: body.querySelector('#bf-fin-due').value,
            notes: body.querySelector('#bf-notes').value.trim(),
            items: lines.map(l => ({ product_id: l.product.id, quantity: l.quantity, unit_cost: l.unit_cost }))
          }
        });
        toast(`Movimentação ${res.batch.code} registrada com sucesso!`, 'success');
        if (type === 'entrada') {
          const printNow = await confirmDialog({
            title: `Entrada ${res.batch.code} registrada!`,
            message: 'Deseja abrir o Gerador de Etiquetas com os produtos e quantidades desta entrada?',
            confirmText: 'Imprimir Etiquetas'
          });
          if (printNow) {
            ctx.navigate('labels', { addProducts: res.items.map(it => ({ product_id: it.product_id, qty: Math.min(200, Math.round(it.quantity) || 1) })) });
            return;
          }
        }
        // Recarrega lista de produtos atualizada
        const fresh = await api('/api/products');
        products.splice(0, products.length, ...fresh);
        lines = [];
        body.querySelector('#bf-doc').value = '';
        body.querySelector('#bf-notes').value = '';
        renderLines();
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    renderLines();
  }

  // ===== TAB 2: HISTÓRICO DE ESTOQUE =====
  async function drawStockHistory() {
    let st = { start: daysAgoIso(30), end: todayIso(), type: '', q: '' };
    let rows = [];
    body.innerHTML = `
      <div class="toolbar">
        <div class="toolbar-group">
          <div class="search-box">${icon('search', 15)}<input id="sh-q" class="input" placeholder="Produto, NF, lote ou motivo..." /></div>
          <input id="sh-start" type="date" class="input" value="${st.start}" style="width:auto" />
          <input id="sh-end" type="date" class="input" value="${st.end}" style="width:auto" />
          <select id="sh-type" class="select" style="width:auto">
            <option value="">Todos os tipos</option>
            ${Object.entries(MOV_TYPE_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
          </select>
        </div>
        <button class="btn btn-outline btn-sm" id="sh-csv">${icon('download', 14)} Exportar CSV</button>
      </div>
      <div class="card"><div class="table-wrap">
        <table class="table">
          <thead><tr><th>Data/Hora</th><th>Tipo</th><th>Produto</th><th class="text-right">Qtd.</th><th class="text-right">Anterior → Novo</th><th class="text-right">Custo Unit.</th><th>Motivo / Ref.</th><th>Operador</th></tr></thead>
          <tbody id="sh-tbody"></tbody>
        </table>
      </div></div>
    `;
    const load = async () => {
      rows = await api(`/api/stock/movements?${new URLSearchParams(st).toString()}`);
      const tb = body.querySelector('#sh-tbody');
      tb.innerHTML = rows.length ? rows.map(r => {
        const cls = (r.type === 'entrada' || r.type === 'cancelamento') ? 'badge-success' : (r.type === 'saida' || r.type === 'venda') ? 'badge-danger' : 'badge-info';
        return `
          <tr>
            <td class="tabular text-muted">${fmtDateTime(r.created_at)}</td>
            <td><span class="badge ${cls}">${MOV_TYPE_LABELS[r.type] || r.type}</span></td>
            <td><div class="fw-600">${esc(r.product_name)}</div><div class="text-muted mono" style="font-size:11px">${esc(r.product_barcode || '')}</div></td>
            <td class="text-right tabular fw-700 ${r.quantity >= 0 ? 'text-success' : 'text-danger'}">${r.quantity > 0 ? '+' : ''}${num(r.quantity)} ${esc(r.unit)}</td>
            <td class="text-right tabular text-muted">${num(r.previous_stock)} → <strong style="color:var(--text)">${num(r.new_stock)}</strong></td>
            <td class="text-right tabular">${brl(r.unit_cost)}</td>
            <td>${esc(r.reason)}${r.batch_code ? ` <span class="badge badge-neutral">${esc(r.batch_code)}</span>` : ''}${r.document_ref ? ` <span class="mono text-muted">NF ${esc(r.document_ref)}</span>` : ''}</td>
            <td>${esc(r.user_name)}</td>
          </tr>
        `;
      }).join('') : `<tr><td colspan="8" class="text-center text-muted" style="padding:32px">Nenhuma movimentação encontrada.</td></tr>`;
    };
    body.querySelector('#sh-q').oninput = e => { st.q = e.target.value; load(); };
    body.querySelector('#sh-start').onchange = e => { st.start = e.target.value; load(); };
    body.querySelector('#sh-end').onchange = e => { st.end = e.target.value; load(); };
    body.querySelector('#sh-type').onchange = e => { st.type = e.target.value; load(); };
    body.querySelector('#sh-csv').onclick = () => exportCsv('movimentacoes-estoque.csv',
      ['Data', 'Tipo', 'Produto', 'Barcode', 'Qtd', 'Anterior', 'Novo', 'Custo Unit', 'Motivo', 'Lote', 'NF', 'Operador'],
      rows.map(r => [fmtDateTime(r.created_at), MOV_TYPE_LABELS[r.type] || r.type, r.product_name, r.product_barcode || '', r.quantity, r.previous_stock, r.new_stock, r.unit_cost.toFixed(2), r.reason, r.batch_code || '', r.document_ref || '', r.user_name])
    );
    await load();
  }

  // ===== TAB 3: FINANCEIRO (FLUXO DE CAIXA) =====
  async function drawFinance() {
    let st = { start: daysAgoIso(30), end: todayIso(), type: '', status: '', q: '' };
    let entries = [];
    body.innerHTML = `
      <div class="toolbar">
        <div class="toolbar-group">
          <div class="search-box">${icon('search', 15)}<input id="fin-q" class="input" placeholder="Descrição ou categoria..." /></div>
          <input id="fin-start" type="date" class="input" value="${st.start}" style="width:auto" />
          <input id="fin-end" type="date" class="input" value="${st.end}" style="width:auto" />
          <select id="fin-type" class="select" style="width:auto">
            <option value="">Todos tipos</option>
            <option value="entrada">Entradas</option>
            <option value="saida">Saídas</option>
            <option value="suprimento">Suprimento</option>
            <option value="sangria">Sangria</option>
          </select>
          <select id="fin-status" class="select" style="width:auto">
            <option value="">Todos status</option>
            <option value="pago">Pagos / Recebidos</option>
            <option value="pendente">Pendentes</option>
          </select>
        </div>
        <div class="toolbar-group">
          <button class="btn btn-outline btn-sm" id="fin-csv">${icon('download', 14)} CSV</button>
          <button class="btn btn-success btn-sm" id="fin-new-in">${icon('plus', 14)} Nova Entrada</button>
          <button class="btn btn-danger btn-sm" id="fin-new-out">${icon('plus', 14)} Nova Saída</button>
        </div>
      </div>

      <div class="kpi-grid" id="fin-kpis"></div>

      <div class="card"><div class="table-wrap">
        <table class="table">
          <thead><tr><th>Data</th><th>Tipo</th><th>Categoria</th><th>Descrição</th><th>Forma</th><th>Venc.</th><th class="text-right">Valor</th><th>Status</th><th class="text-right">Ações</th></tr></thead>
          <tbody id="fin-tbody"></tbody>
        </table>
      </div></div>
    `;

    const load = async () => {
      const data = await api(`/api/finance?${new URLSearchParams(st).toString()}`);
      entries = data.entries;
      const sm = data.summary;
      body.querySelector('#fin-kpis').innerHTML = `
        <div class="kpi-card"><div class="kpi-label">Entradas Pagas</div><div class="kpi-value text-success">${brl(sm.total_in)}</div><div class="kpi-sub">Pendente a receber: ${brl(sm.pending_in)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Saídas Pagas</div><div class="kpi-value text-danger">${brl(sm.total_out)}</div><div class="kpi-sub">Pendente a pagar: ${brl(sm.pending_out)}</div></div>
        <div class="kpi-card"><div class="kpi-label">Saldo do Período</div><div class="kpi-value ${sm.balance >= 0 ? 'text-primary' : 'text-danger'}">${brl(sm.balance)}</div><div class="kpi-sub">Fluxo líquido realizado</div></div>
      `;
      const typeLabel = { entrada: 'Entrada', saida: 'Saída', suprimento: 'Suprimento', sangria: 'Sangria' };
      body.querySelector('#fin-tbody').innerHTML = entries.length ? entries.map(e => {
        const isPos = e.type === 'entrada' || e.type === 'suprimento';
        return `
          <tr>
            <td class="tabular text-muted">${fmtDateTime(e.created_at)}</td>
            <td><span class="badge ${isPos ? 'badge-success' : 'badge-danger'}">${typeLabel[e.type]}</span></td>
            <td>${esc(e.category)}</td>
            <td><div class="fw-600">${esc(e.description)}</div>${e.notes ? `<div class="text-muted" style="font-size:11px">${esc(e.notes)}</div>` : ''}</td>
            <td>${esc(METHOD_LABELS[e.payment_method] || e.payment_method || '—')}</td>
            <td class="tabular text-muted">${fmtDate(e.due_date)}</td>
            <td class="text-right tabular fw-700 ${isPos ? 'text-success' : 'text-danger'}">${isPos ? '+' : '-'} ${brl(e.amount)}</td>
            <td>${e.status === 'pago' ? '<span class="badge badge-success">Pago</span>' : '<span class="badge badge-warning">Pendente</span>'}</td>
            <td class="text-right" style="white-space:nowrap">
              ${e.status === 'pendente' ? `<button class="btn btn-outline btn-sm" data-settle="${e.id}">${icon('check', 13)} Baixar</button>` : ''}
              ${!e.sale_id && ctx.user.role === 'admin' ? `<button class="btn btn-ghost btn-icon btn-sm text-danger" data-fdel="${e.id}">${icon('trash', 14)}</button>` : ''}
            </td>
          </tr>
        `;
      }).join('') : `<tr><td colspan="9" class="text-center text-muted" style="padding:32px">Nenhum lançamento no período.</td></tr>`;

      body.querySelectorAll('[data-settle]').forEach(b => b.onclick = async () => {
        await api(`/api/finance/${b.dataset.settle}/settle`, { method: 'POST', body: { attach_cash: false } });
        toast('Lançamento baixado como pago!', 'success');
        load();
      });
      body.querySelectorAll('[data-fdel]').forEach(b => b.onclick = async () => {
        const ok = await confirmDialog({ title: 'Excluir lançamento?', message: 'Esta ação não pode ser desfeita.', confirmText: 'Excluir', danger: true });
        if (!ok) return;
        await api(`/api/finance/${b.dataset.fdel}`, { method: 'DELETE' });
        toast('Lançamento excluído.', 'info'); load();
      });
    };

    const openFinModal = (type) => {
      const cats = type === 'entrada'
        ? ['Outras Receitas', 'Serviços', 'Recebimento Crediário', 'Investimento', 'Devolução']
        : ['Fornecedores', 'Aluguel', 'Energia & Água', 'Internet & Telefone', 'Salários', 'Impostos', 'Manutenção', 'Outras Despesas'];
      openModal({
        title: type === 'entrada' ? 'Nova Entrada Financeira' : 'Nova Saída / Despesa',
        size: 'md',
        bodyHtml: `
          <div class="field"><label class="label">Descrição *</label><input id="fm-desc" class="input" placeholder="Ex: ${type === 'entrada' ? 'Venda de equipamento usado' : 'Conta de energia elétrica'}" /></div>
          <div class="field-row">
            <div class="field"><label class="label">Valor (R$) *</label><input id="fm-amt" type="number" step="0.01" min="0" class="input tabular" /></div>
            <div class="field"><label class="label">Categoria</label><select id="fm-cat" class="select">${cats.map(c => `<option>${c}</option>`).join('')}</select></div>
          </div>
          <div class="field-row-3">
            <div class="field"><label class="label">Forma</label><select id="fm-method" class="select">${Object.entries(METHOD_LABELS).filter(([k]) => k !== 'crediario').map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
            <div class="field"><label class="label">Status</label><select id="fm-status" class="select"><option value="pago">Pago / Recebido</option><option value="pendente">Pendente</option></select></div>
            <div class="field"><label class="label">Vencimento</label><input id="fm-due" type="date" class="input" value="${todayIso()}" /></div>
          </div>
          <div class="field"><label class="checkbox-label"><input type="checkbox" id="fm-cash" /> Vincular ao saldo em dinheiro do caixa aberto</label></div>
          <div class="field" style="margin:0"><label class="label">Observações</label><input id="fm-notes" class="input" /></div>
        `,
        footerHtml: `<button class="btn btn-outline" data-modal-close>Cancelar</button><button class="btn ${type === 'entrada' ? 'btn-success' : 'btn-danger'}" id="fm-save">Salvar Lançamento</button>`,
        onMount: (el, close) => {
          el.querySelector('#fm-save').onclick = async () => {
            try {
              await api('/api/finance', {
                method: 'POST',
                body: {
                  type,
                  description: el.querySelector('#fm-desc').value.trim(),
                  amount: Number(el.querySelector('#fm-amt').value),
                  category: el.querySelector('#fm-cat').value,
                  payment_method: el.querySelector('#fm-method').value,
                  status: el.querySelector('#fm-status').value,
                  due_date: el.querySelector('#fm-due').value,
                  attach_cash: el.querySelector('#fm-cash').checked,
                  notes: el.querySelector('#fm-notes').value.trim()
                }
              });
              toast('Lançamento registrado!', 'success');
              const reg = await api('/api/cash-register/current');
              ctx.setCashRegister(reg);
              close(); load();
            } catch (err) { toast(err.message, 'error'); }
          };
        }
      });
    };

    body.querySelector('#fin-q').oninput = e => { st.q = e.target.value; load(); };
    body.querySelector('#fin-start').onchange = e => { st.start = e.target.value; load(); };
    body.querySelector('#fin-end').onchange = e => { st.end = e.target.value; load(); };
    body.querySelector('#fin-type').onchange = e => { st.type = e.target.value; load(); };
    body.querySelector('#fin-status').onchange = e => { st.status = e.target.value; load(); };
    body.querySelector('#fin-new-in').onclick = () => openFinModal('entrada');
    body.querySelector('#fin-new-out').onclick = () => openFinModal('saida');
    body.querySelector('#fin-csv').onclick = () => exportCsv('fluxo-caixa.csv',
      ['Data', 'Tipo', 'Categoria', 'Descricao', 'Forma', 'Vencimento', 'Valor', 'Status'],
      entries.map(e => [fmtDateTime(e.created_at), e.type, e.category, e.description, e.payment_method, e.due_date || '', e.amount.toFixed(2), e.status])
    );
    await load();
  }

  // ===== TAB 4: SESSÕES DE CAIXA =====
  async function drawCashSessions() {
    const [current, history] = await Promise.all([api('/api/cash-register/current'), api('/api/cash-register/history')]);
    ctx.setCashRegister(current);

    body.innerHTML = `
      <div class="card" style="margin-bottom:16px">
        <div class="card-header">
          <h3 class="card-title">Caixa Atual</h3>
          ${current ? `<span class="badge badge-success">Aberto desde ${fmtDateTime(current.opened_at)}</span>` : `<span class="badge badge-danger">Fechado</span>`}
        </div>
        <div class="card-body">
          ${current ? `
            <div class="kpi-grid" style="margin-bottom:14px">
              <div class="kpi-card"><div class="kpi-label">Fundo de Troco</div><div class="kpi-value">${brl(current.opening_amount)}</div></div>
              <div class="kpi-card"><div class="kpi-label">Vendas no Caixa</div><div class="kpi-value text-primary">${brl(current.sales_total)}</div><div class="kpi-sub">${current.sales_count} venda(s)</div></div>
              <div class="kpi-card"><div class="kpi-label">Suprimentos / Sangrias</div><div class="kpi-value" style="font-size:18px"><span class="text-success">+${brl(current.suprimentos)}</span> / <span class="text-danger">-${brl(current.sangrias)}</span></div></div>
              <div class="kpi-card"><div class="kpi-label">Esperado em Dinheiro</div><div class="kpi-value text-success">${brl(current.expected_cash_live)}</div></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn btn-outline" id="cs-sup">${icon('arrowUp', 15)} Suprimento (Entrada)</button>
              <button class="btn btn-outline" id="cs-san">${icon('arrowDown', 15)} Sangria (Retirada)</button>
              <button class="btn btn-danger" id="cs-close">${icon('wallet', 15)} Fechar Caixa</button>
            </div>
          ` : `
            <div class="empty-state" style="padding:20px">
              <p>O caixa está fechado no momento. Abra um novo caixa para iniciar as vendas.</p>
              <button class="btn btn-success btn-lg" id="cs-open">${icon('wallet', 18)} Abrir Caixa</button>
            </div>
          `}
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h3 class="card-title">Histórico de Fechamentos</h3></div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>#</th><th>Operador</th><th>Abertura</th><th>Fechamento</th><th class="text-right">Inicial</th><th class="text-right">Esperado</th><th class="text-right">Contado</th><th class="text-right">Diferença</th><th>Status</th></tr></thead>
            <tbody>
              ${history.map(h => `
                <tr>
                  <td class="mono">#${h.id}</td>
                  <td class="fw-600">${esc(h.user_name)}</td>
                  <td class="tabular text-muted">${fmtDateTime(h.opened_at)}</td>
                  <td class="tabular text-muted">${fmtDateTime(h.closed_at)}</td>
                  <td class="text-right tabular">${brl(h.opening_amount)}</td>
                  <td class="text-right tabular">${brl(h.expected_cash)}</td>
                  <td class="text-right tabular fw-700">${h.counted_cash !== null ? brl(h.counted_cash) : '—'}</td>
                  <td class="text-right tabular fw-700 ${(h.difference || 0) < 0 ? 'text-danger' : (h.difference || 0) > 0 ? 'text-success' : ''}">${h.difference !== null ? brl(h.difference) : '—'}</td>
                  <td>${h.status === 'aberto' ? '<span class="badge badge-success">Aberto</span>' : '<span class="badge badge-neutral">Fechado</span>'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const refresh = () => drawCashSessions();
    if (body.querySelector('#cs-open')) body.querySelector('#cs-open').onclick = () => ctx.openCashModal(refresh);
    if (body.querySelector('#cs-sup')) body.querySelector('#cs-sup').onclick = () => ctx.openCashMovementModal('suprimento', refresh);
    if (body.querySelector('#cs-san')) body.querySelector('#cs-san').onclick = () => ctx.openCashMovementModal('sangria', refresh);
    if (body.querySelector('#cs-close')) body.querySelector('#cs-close').onclick = () => ctx.openCashModal(refresh);
  }

  await drawTab();
}
