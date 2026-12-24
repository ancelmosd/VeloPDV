import { api } from '../api.js';
import {
  brl, daysAgoIso, esc, exportCsv, icon, METHOD_LABELS, monthStartIso, num, todayIso
} from '../utils.js';

export async function renderReports(container) {
  let state = { start: monthStartIso(), end: todayIso() };
  let lastData = null;

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <button class="btn btn-outline btn-sm" data-preset="today">Hoje</button>
        <button class="btn btn-outline btn-sm" data-preset="7">7 dias</button>
        <button class="btn btn-outline btn-sm" data-preset="30">30 dias</button>
        <button class="btn btn-outline btn-sm" data-preset="month">Este mês</button>
        <input type="date" id="rep-start" class="input" value="${state.start}" style="width:auto" />
        <input type="date" id="rep-end" class="input" value="${state.end}" style="width:auto" />
      </div>
      <div class="toolbar-group">
        <button class="btn btn-outline btn-sm" id="rep-csv-abc">${icon('download', 14)} Exportar Curva ABC (CSV)</button>
        <button class="btn btn-primary btn-sm" id="rep-print">${icon('print', 14)} Imprimir</button>
      </div>
    </div>
    <div id="rep-content"></div>
  `;

  async function load() {
    const data = await api(`/api/reports?start=${state.start}&end=${state.end}`);
    lastData = data;
    const { sales, by_method, by_operator, by_category, abc_products, stock_valuation, cashflow } = data;
    const totalMethod = by_method.reduce((s, x) => s + x.total, 0) || 1;
    const totalCat = by_category.reduce((s, x) => s + x.revenue, 0) || 1;

    container.querySelector('#rep-content').innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Faturamento Líquido</div>
          <div class="kpi-value text-primary">${brl(sales.net_revenue)}</div>
          <div class="kpi-sub">${sales.sales_count} venda(s) • Ticket ${brl(sales.ticket_avg)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Lucro Bruto &amp; Margem</div>
          <div class="kpi-value text-success">${brl(sales.gross_profit)}</div>
          <div class="kpi-sub">Margem: <strong>${sales.margin_pct.toFixed(1)}%</strong> • CMV: ${brl(sales.total_cost)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Descontos &amp; Estornos</div>
          <div class="kpi-value text-danger" style="font-size:20px">${brl(sales.total_discounts)}</div>
          <div class="kpi-sub">${sales.cancelled_count} cancelada(s) (${brl(sales.cancelled_total)})</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Fluxo Financeiro (Caixa)</div>
          <div class="kpi-value ${cashflow.net >= 0 ? 'text-success' : 'text-danger'}" style="font-size:20px">${brl(cashflow.net)}</div>
          <div class="kpi-sub">Entradas ${brl(cashflow.total_in)} • Saídas ${brl(cashflow.total_out)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Posição de Estoque</div>
          <div class="kpi-value" style="font-size:20px">${brl(stock_valuation.sale_value)}</div>
          <div class="kpi-sub">Custo: ${brl(stock_valuation.cost_value)} • Lucro pot.: ${brl(stock_valuation.potential_profit)}</div>
        </div>
      </div>

      <div class="grid-3" style="margin-bottom:16px">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Por Forma de Pagamento</h3></div>
          <div class="card-body">
            ${by_method.length ? by_method.map(m => {
              const pct = Math.round((m.total / totalMethod) * 100);
              return `<div style="margin-bottom:10px">
                <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px">
                  <span class="fw-600">${esc(METHOD_LABELS[m.method] || m.method)} (${m.count})</span>
                  <span class="tabular fw-700">${brl(m.total)} (${pct}%)</span>
                </div>
                <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
              </div>`;
            }).join('') : '<div class="text-muted text-center">Sem dados</div>'}
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Por Categoria</h3></div>
          <div class="card-body">
            ${by_category.length ? by_category.map(c => {
              const pct = Math.round((c.revenue / totalCat) * 100);
              return `<div style="margin-bottom:10px">
                <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px">
                  <span class="fw-600">${esc(c.category)}</span>
                  <span class="tabular fw-700">${brl(c.revenue)} (${pct}%)</span>
                </div>
                <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:var(--purple)"></div></div>
              </div>`;
            }).join('') : '<div class="text-muted text-center">Sem dados</div>'}
          </div>
        </div>

        <div class="card">
          <div class="card-header"><h3 class="card-title">Por Operador</h3></div>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Operador</th><th class="text-right">Vendas</th><th class="text-right">Total</th><th class="text-right">Lucro</th></tr></thead>
              <tbody>
                ${by_operator.length ? by_operator.map(o => `
                  <tr>
                    <td class="fw-600">${esc(o.name)}</td>
                    <td class="text-right tabular">${o.count}</td>
                    <td class="text-right tabular fw-700">${brl(o.total)}</td>
                    <td class="text-right tabular text-success">${brl(o.profit)}</td>
                  </tr>
                `).join('') : '<tr><td colspan="4" class="text-center text-muted">Sem dados</td></tr>'}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Curva ABC de Produtos</h3>
          <span class="text-muted" style="font-size:12px">A: até 80% da receita • B: 80–95% • C: acima de 95%</span>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Classe</th><th>Produto</th><th class="text-right">Qtd.</th><th class="text-right">Receita</th><th class="text-right">Custo</th><th class="text-right">Lucro</th><th class="text-right">% Part.</th></tr></thead>
            <tbody>
              ${abc_products.length ? abc_products.map(p => {
                const cls = p.abc === 'A' ? 'badge-success' : p.abc === 'B' ? 'badge-warning' : 'badge-neutral';
                return `
                  <tr>
                    <td><span class="badge ${cls}">Curva ${p.abc}</span></td>
                    <td><div class="fw-600">${esc(p.product_name)}</div><div class="mono text-muted" style="font-size:11px">${esc(p.product_barcode || '')}</div></td>
                    <td class="text-right tabular">${num(p.qty)} ${esc(p.unit)}</td>
                    <td class="text-right tabular fw-700">${brl(p.revenue)}</td>
                    <td class="text-right tabular text-muted">${brl(p.cost)}</td>
                    <td class="text-right tabular text-success fw-600">${brl(p.profit)}</td>
                    <td class="text-right tabular">${p.share_pct.toFixed(1)}%</td>
                  </tr>
                `;
              }).join('') : '<tr><td colspan="7" class="text-center text-muted" style="padding:28px">Nenhuma venda registrada no período selecionado.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  container.querySelectorAll('[data-preset]').forEach(btn => btn.onclick = () => {
    const p = btn.dataset.preset;
    state.end = todayIso();
    if (p === 'today') state.start = todayIso();
    if (p === '7') state.start = daysAgoIso(6);
    if (p === '30') state.start = daysAgoIso(29);
    if (p === 'month') state.start = monthStartIso();
    container.querySelector('#rep-start').value = state.start;
    container.querySelector('#rep-end').value = state.end;
    load();
  });
  container.querySelector('#rep-start').onchange = e => { state.start = e.target.value; load(); };
  container.querySelector('#rep-end').onchange = e => { state.end = e.target.value; load(); };
  container.querySelector('#rep-print').onclick = () => window.print();
  container.querySelector('#rep-csv-abc').onclick = () => {
    if (!lastData) return;
    exportCsv(`curva-abc-${state.start}-${state.end}.csv`,
      ['Classe', 'Produto', 'Barcode', 'Qtd', 'Receita', 'Custo', 'Lucro', 'Participacao %'],
      lastData.abc_products.map(p => [p.abc, p.product_name, p.product_barcode || '', p.qty, p.revenue.toFixed(2), p.cost.toFixed(2), p.profit.toFixed(2), p.share_pct.toFixed(2)])
    );
  };

  await load();
}
