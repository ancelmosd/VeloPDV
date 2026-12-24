import { api } from '../api.js';
import {
  brl, daysAgoIso, esc, exportCsv, fmtDateTime, formatMethods, icon, METHOD_LABELS, num, openModal, promptDialog, toast, todayIso
} from '../utils.js';
import { openReceiptModal } from '../print.js';

export async function renderSales(container, ctx) {
  let state = { start: daysAgoIso(30), end: todayIso(), q: '', status: '', method: '' };

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <div class="search-box">
          ${icon('search', 16)}
          <input class="input" id="sales-q" placeholder="Código, cliente ou CPF..." />
        </div>
        <input type="date" class="input" id="sales-start" value="${state.start}" style="width:auto" />
        <input type="date" class="input" id="sales-end" value="${state.end}" style="width:auto" />
        <select class="select" id="sales-status" style="width:auto">
          <option value="">Todos os status</option>
          <option value="concluida">Concluídas</option>
          <option value="cancelada">Canceladas</option>
        </select>
        <select class="select" id="sales-method" style="width:auto">
          <option value="">Todos os pagamentos</option>
          ${Object.entries(METHOD_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
        </select>
      </div>
      <div class="toolbar-group">
        <button class="btn btn-outline btn-sm" id="sales-csv">${icon('download', 14)} Exportar CSV</button>
        <button class="btn btn-primary btn-sm" id="sales-new">${icon('cart', 14)} Nova Venda</button>
      </div>
    </div>

    <div class="kpi-grid" id="sales-kpis"></div>

    <div class="card">
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>Código</th>
              <th>Data/Hora</th>
              <th>Cliente</th>
              <th>Operador</th>
              <th>Pagamento</th>
              <th class="text-right">Itens</th>
              <th class="text-right">Desconto</th>
              <th class="text-right">Total</th>
              <th class="text-right">Lucro</th>
              <th>Status</th>
              <th class="text-right">Ações</th>
            </tr>
          </thead>
          <tbody id="sales-tbody"></tbody>
        </table>
      </div>
    </div>
  `;

  let currentSales = [];

  async function load() {
    const qs = new URLSearchParams({
      start: state.start, end: state.end, q: state.q, status: state.status, method: state.method
    }).toString();
    currentSales = await api(`/api/sales?${qs}`);

    const valid = currentSales.filter(s => s.status === 'concluida');
    const sumTotal = valid.reduce((a, s) => a + s.total, 0);
    const sumProfit = valid.reduce((a, s) => a + (s.total - s.total_cost), 0);
    const sumCancel = currentSales.filter(s => s.status === 'cancelada').length;

    container.querySelector('#sales-kpis').innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Vendas Concluídas</div><div class="kpi-value">${valid.length}</div><div class="kpi-sub">${sumCancel} cancelada(s) no período</div></div>
      <div class="kpi-card"><div class="kpi-label">Total Vendido</div><div class="kpi-value text-primary">${brl(sumTotal)}</div><div class="kpi-sub">Ticket médio: ${brl(valid.length ? sumTotal / valid.length : 0)}</div></div>
      <div class="kpi-card"><div class="kpi-label">Lucro Bruto</div><div class="kpi-value text-success">${brl(sumProfit)}</div><div class="kpi-sub">Margem: ${sumTotal > 0 ? ((sumProfit / sumTotal) * 100).toFixed(1) : '0.0'}%</div></div>
    `;

    const tbody = container.querySelector('#sales-tbody');
    if (!currentSales.length) {
      tbody.innerHTML = `<tr><td colspan="11" class="text-center text-muted" style="padding:36px">Nenhuma venda encontrada no filtro selecionado.</td></tr>`;
      return;
    }
    tbody.innerHTML = currentSales.map(s => {
      const profit = s.total - s.total_cost;
      return `
        <tr>
          <td class="mono fw-700">${esc(s.code)}</td>
          <td class="tabular text-muted">${fmtDateTime(s.created_at)}</td>
          <td>${esc(s.customer_name || 'Consumidor Final')}</td>
          <td>${esc(s.user_name)}</td>
          <td>${esc(formatMethods(s.methods))}</td>
          <td class="text-right tabular">${num(s.items_count)}</td>
          <td class="text-right tabular text-danger">${s.discount > 0 ? '-' + brl(s.discount) : '—'}</td>
          <td class="text-right tabular fw-700">${brl(s.total)}</td>
          <td class="text-right tabular ${profit >= 0 ? 'text-success' : 'text-danger'}">${s.status === 'concluida' ? brl(profit) : '—'}</td>
          <td>${s.status === 'concluida' ? '<span class="badge badge-success">Concluída</span>' : '<span class="badge badge-danger">Cancelada</span>'}</td>
          <td class="text-right" style="white-space:nowrap">
            <button class="btn btn-ghost btn-icon btn-sm" data-view="${s.id}" title="Ver detalhes">${icon('eye', 15)}</button>
            <button class="btn btn-ghost btn-icon btn-sm" data-print="${s.id}" title="Reimprimir cupom">${icon('print', 15)}</button>
            ${s.status === 'concluida' ? `<button class="btn btn-ghost btn-icon btn-sm text-danger" data-cancel="${s.id}" title="Cancelar / Estornar">${icon('ban', 15)}</button>` : ''}
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-view]').forEach(b => b.onclick = async () => {
      const sale = await api(`/api/sales/${b.dataset.view}`);
      openDetail(sale);
    });
    tbody.querySelectorAll('[data-print]').forEach(b => b.onclick = async () => {
      const sale = await api(`/api/sales/${b.dataset.print}`);
      openReceiptModal(sale, ctx.settings);
    });
    tbody.querySelectorAll('[data-cancel]').forEach(b => b.onclick = async () => {
      const reason = await promptDialog({
        title: 'Cancelar / Estornar Venda',
        label: 'Informe o motivo obrigatório (os itens voltarão ao estoque):',
        placeholder: 'Ex: Desistência do cliente / Erro de lançamento',
        confirmText: 'Estornar Venda'
      });
      if (!reason) return;
      try {
        await api(`/api/sales/${b.dataset.cancel}/cancel`, { method: 'POST', body: { reason } });
        toast('Venda cancelada! Estoque e financeiro estornados.', 'success');
        load();
        const reg = await api('/api/cash-register/current');
        ctx.setCashRegister(reg);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  function openDetail(sale) {
    openModal({
      title: `Detalhes da Venda — ${esc(sale.code)}`,
      size: 'lg',
      bodyHtml: `
        <div class="field-row-3" style="margin-bottom:14px">
          <div><div class="label">Data/Hora</div><div class="fw-600">${fmtDateTime(sale.created_at)}</div></div>
          <div><div class="label">Cliente</div><div class="fw-600">${esc(sale.customer_name || 'Consumidor Final')}</div></div>
          <div><div class="label">Operador</div><div class="fw-600">${esc(sale.user_name)}</div></div>
        </div>
        ${sale.status === 'cancelada' ? `<div style="padding:10px 12px;border-radius:8px;background:var(--danger-soft);color:var(--danger);margin-bottom:14px"><strong>VENDA CANCELADA</strong> em ${fmtDateTime(sale.cancelled_at)} por ${esc(sale.cancelled_by_name || '')} — Motivo: ${esc(sale.cancel_reason)}</div>` : ''}
        <table class="table" style="margin-bottom:14px">
          <thead><tr><th>Produto</th><th class="text-right">Qtd.</th><th class="text-right">Unit.</th><th class="text-right">Desc.</th><th class="text-right">Total</th></tr></thead>
          <tbody>
            ${sale.items.map(it => `
              <tr>
                <td><div class="fw-600">${esc(it.product_name)}</div><div class="text-muted mono" style="font-size:11px">${esc(it.product_barcode || it.product_sku || '')}</div></td>
                <td class="text-right tabular">${num(it.quantity)} ${esc(it.unit)}</td>
                <td class="text-right tabular">${brl(it.unit_price)}</td>
                <td class="text-right tabular text-danger">${it.discount > 0 ? '-' + brl(it.discount) : '—'}</td>
                <td class="text-right tabular fw-700">${brl(it.total)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <div class="grid-2">
          <div>
            <div class="label" style="margin-bottom:6px">Pagamentos</div>
            ${sale.payments.map(p => `<div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border)"><span>${METHOD_LABELS[p.method]}${p.installments > 1 ? ` (${p.installments}x)` : ''}</span><strong>${brl(p.amount)}</strong></div>`).join('')}
            ${sale.change_amount > 0 ? `<div style="display:flex;justify-content:space-between;padding:6px 0;color:var(--success)"><span>Troco</span><strong>${brl(sale.change_amount)}</strong></div>` : ''}
          </div>
          <div>
            <div style="display:flex;justify-content:space-between;padding:4px 0"><span class="text-muted">Subtotal</span><span class="tabular">${brl(sale.subtotal)}</span></div>
            <div style="display:flex;justify-content:space-between;padding:4px 0"><span class="text-muted">Desconto</span><span class="tabular text-danger">- ${brl(sale.discount)}</span></div>
            <div style="display:flex;justify-content:space-between;padding:4px 0"><span class="text-muted">Acréscimo</span><span class="tabular">+ ${brl(sale.surcharge)}</span></div>
            <div style="display:flex;justify-content:space-between;padding:8px 0;font-size:18px;font-weight:800;border-top:2px solid var(--border);margin-top:4px"><span>Total</span><span class="tabular text-primary">${brl(sale.total)}</span></div>
            <div style="display:flex;justify-content:space-between;padding:2px 0;font-size:12.5px"><span class="text-muted">Custo dos itens</span><span class="tabular">${brl(sale.total_cost)}</span></div>
            <div style="display:flex;justify-content:space-between;padding:2px 0;font-size:12.5px"><span class="text-muted">Lucro bruto</span><span class="tabular fw-700 text-success">${brl(sale.total - sale.total_cost)}</span></div>
          </div>
        </div>
      `,
      footerHtml: `
        <button class="btn btn-outline" data-modal-close>Fechar</button>
        <button class="btn btn-primary" data-print-cupom>${icon('print', 15)} Imprimir Cupom</button>
      `,
      onMount: (el) => {
        el.querySelector('[data-print-cupom]').onclick = () => openReceiptModal(sale, ctx.settings);
      }
    });
  }

  container.querySelector('#sales-q').oninput = e => { state.q = e.target.value; load(); };
  container.querySelector('#sales-start').onchange = e => { state.start = e.target.value; load(); };
  container.querySelector('#sales-end').onchange = e => { state.end = e.target.value; load(); };
  container.querySelector('#sales-status').onchange = e => { state.status = e.target.value; load(); };
  container.querySelector('#sales-method').onchange = e => { state.method = e.target.value; load(); };
  container.querySelector('#sales-new').onclick = () => ctx.navigate('pdv');
  container.querySelector('#sales-csv').onclick = () => {
    exportCsv(`vendas-${state.start}-${state.end}.csv`,
      ['Código', 'Data', 'Cliente', 'Operador', 'Pagamento', 'Subtotal', 'Desconto', 'Total', 'Custo', 'Lucro', 'Status'],
      currentSales.map(s => [s.code, fmtDateTime(s.created_at), s.customer_name || 'Consumidor Final', s.user_name, formatMethods(s.methods), s.subtotal.toFixed(2), s.discount.toFixed(2), s.total.toFixed(2), s.total_cost.toFixed(2), (s.total - s.total_cost).toFixed(2), s.status])
    );
  };

  await load();
}
