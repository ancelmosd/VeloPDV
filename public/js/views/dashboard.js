import { api } from '../api.js';
import { brl, esc, fmtDateTime, formatMethods, icon, METHOD_LABELS, num } from '../utils.js';

function renderBarChart(days) {
  const maxVal = Math.max(10, ...days.map(d => d.revenue));
  const w = 600, h = 210, padL = 56, padB = 28, padT = 16, padR = 16;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;
  const barW = Math.min(48, (chartW / days.length) * 0.56);
  const step = chartW / days.length;

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map(f => {
    const y = padT + chartH - f * chartH;
    const val = maxVal * f;
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="${f === 0 ? '' : '3 3'}"/>
      <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="var(--text-muted)">${val >= 1000 ? 'R$' + (val / 1000).toFixed(1) + 'k' : 'R$' + Math.round(val)}</text>
    `;
  }).join('');

  const bars = days.map((d, i) => {
    const bh = Math.max(2, (d.revenue / maxVal) * chartH);
    const x = padL + i * step + (step - barW) / 2;
    const y = padT + chartH - bh;
    const isToday = i === days.length - 1;
    return `
      <g>
        <title>${d.label}: ${brl(d.revenue)} (${d.count} vendas) | Lucro: ${brl(d.profit)}</title>
        <rect x="${x}" y="${y}" width="${barW}" height="${bh}" rx="6" fill="${isToday ? 'var(--primary)' : 'var(--info)'}" opacity="${isToday ? '1' : '0.68'}"/>
        ${d.revenue > 0 ? `<text x="${x + barW / 2}" y="${y - 5}" text-anchor="middle" font-size="10" font-weight="700" fill="var(--text)">${d.revenue >= 1000 ? (d.revenue / 1000).toFixed(1) + 'k' : Math.round(d.revenue)}</text>` : ''}
        <text x="${x + barW / 2}" y="${h - 8}" text-anchor="middle" font-size="11" font-weight="${isToday ? '700' : '500'}" fill="${isToday ? 'var(--primary)' : 'var(--text-muted)'}">${d.label}</text>
      </g>
    `;
  }).join('');

  return `<svg viewBox="0 0 ${w} ${h}" style="width:100%;height:220px;display:block">${gridLines}${bars}</svg>`;
}

export async function renderDashboard(container, ctx) {
  container.innerHTML = `<div class="empty-state">Carregando painel...</div>`;
  const data = await api('/api/dashboard');
  const { today, inventory, finance, cash_register: cash, chart_7days, payment_mix, top_products, low_stock, recent_sales } = data;
  ctx.setCashRegister(cash);
  ctx.setLowStockBadge(inventory.low_stock_count);

  const totalMix = payment_mix.reduce((s, p) => s + p.total, 0) || 1;
  const methodColors = { dinheiro: 'var(--success)', pix: '#0d9488', debito: 'var(--info)', credito: 'var(--purple)', crediario: 'var(--warning)' };

  container.innerHTML = `
    <div class="toolbar">
      <div>
        <div style="font-size:13px;color:var(--text-muted)">Resumo em tempo real da operação de hoje</div>
      </div>
      <div class="toolbar-group">
        <button class="btn btn-outline btn-sm" id="dash-refresh">${icon('refresh', 14)} Atualizar</button>
        <button class="btn btn-outline btn-sm" id="dash-entry">${icon('swap', 14)} Nova Entrada</button>
        <button class="btn btn-primary btn-sm" id="dash-open-pdv">${icon('cart', 14)} Abrir Frente de Caixa</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Faturamento Hoje</span>
          <span class="kpi-icon" style="background:var(--primary-soft);color:var(--primary)">${icon('dollar')}</span>
        </div>
        <div class="kpi-value">${brl(today.revenue)}</div>
        <div class="kpi-sub">${today.sales_count} venda(s) • Ticket médio ${brl(today.ticket_avg)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Lucro Estimado Hoje</span>
          <span class="kpi-icon" style="background:var(--success-soft);color:var(--success)">${icon('trending')}</span>
        </div>
        <div class="kpi-value text-success">${brl(today.profit)}</div>
        <div class="kpi-sub">Descontos aplicados: ${brl(today.discounts)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Saldo em Caixa</span>
          <span class="kpi-icon" style="background:${cash ? 'var(--info-soft)' : 'var(--danger-soft)'};color:${cash ? 'var(--info)' : 'var(--danger)'}">${icon('wallet')}</span>
        </div>
        <div class="kpi-value">${cash ? brl(cash.expected_cash_live) : 'Fechado'}</div>
        <div class="kpi-sub">${cash ? `Aberto por ${esc(cash.user_name)}` : 'Abra o caixa para vender'}</div>
      </div>
      <div class="kpi-card" style="cursor:pointer" id="kpi-low-stock">
        <div class="kpi-top">
          <span class="kpi-label">Estoque Baixo / Zerado</span>
          <span class="kpi-icon" style="background:${inventory.low_stock_count > 0 ? 'var(--warning-soft)' : 'var(--success-soft)'};color:${inventory.low_stock_count > 0 ? 'var(--warning)' : 'var(--success)'}">${icon('alert')}</span>
        </div>
        <div class="kpi-value ${inventory.low_stock_count > 0 ? 'text-warning' : ''}">${inventory.low_stock_count}</div>
        <div class="kpi-sub">${inventory.out_of_stock_count} zerado(s) de ${inventory.total_products} produtos</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Contas &amp; Crediário</span>
          <span class="kpi-icon" style="background:var(--purple-soft);color:var(--purple)">${icon('receipt')}</span>
        </div>
        <div class="kpi-value text-danger" style="font-size:20px">${brl(finance.pending_payables_total)}</div>
        <div class="kpi-sub">${finance.pending_payables_count} conta(s) a pagar • A receber: ${brl(finance.receivables_total)}</div>
      </div>
    </div>

    <div class="grid-2-1" style="margin-bottom:16px">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Vendas dos Últimos 7 Dias</h3>
          <span class="badge badge-primary tabular">Total: ${brl(chart_7days.reduce((s, d) => s + d.revenue, 0))}</span>
        </div>
        <div class="card-body">${renderBarChart(chart_7days)}</div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Formas de Pagamento (7 dias)</h3>
        </div>
        <div class="card-body">
          ${payment_mix.length ? payment_mix.map(p => {
            const pct = Math.round((p.total / totalMix) * 100);
            return `
              <div style="margin-bottom:12px">
                <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px">
                  <span class="fw-600">${esc(METHOD_LABELS[p.method] || p.method)}</span>
                  <span class="tabular fw-700">${brl(p.total)} <span class="text-muted fw-600">(${pct}%)</span></span>
                </div>
                <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${methodColors[p.method] || 'var(--primary)'}"></div></div>
              </div>
            `;
          }).join('') : `<div class="empty-state" style="padding:20px">Sem vendas no período</div>`}
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Alertas de Estoque Baixo</h3>
          <button class="btn btn-ghost btn-sm" id="dash-go-stock">Ver todos</button>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Produto</th><th class="text-right">Atual</th><th class="text-right">Mín.</th><th class="text-right">Status</th></tr></thead>
            <tbody>
              ${low_stock.length ? low_stock.slice(0, 7).map(p => `
                <tr>
                  <td><div class="fw-600">${esc(p.name)}</div><div class="text-muted mono" style="font-size:11px">${esc(p.barcode || p.sku || '')}</div></td>
                  <td class="text-right tabular fw-700">${num(p.stock)} ${esc(p.unit)}</td>
                  <td class="text-right tabular text-muted">${num(p.min_stock)}</td>
                  <td class="text-right">${p.stock <= 0 ? '<span class="badge badge-danger">Zerado</span>' : '<span class="badge badge-warning">Baixo</span>'}</td>
                </tr>
              `).join('') : `<tr><td colspan="4" class="text-center text-muted" style="padding:24px">Estoque 100% abastecido!</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Top Produtos (7 dias)</h3>
          <button class="btn btn-ghost btn-sm" id="dash-go-reports">Relatórios</button>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Produto</th><th class="text-right">Qtd.</th><th class="text-right">Receita</th></tr></thead>
            <tbody>
              ${top_products.length ? top_products.map((p, idx) => `
                <tr>
                  <td><span class="badge badge-neutral" style="margin-right:6px">#${idx + 1}</span><span class="fw-600">${esc(p.product_name)}</span></td>
                  <td class="text-right tabular">${num(p.qty)} ${esc(p.unit)}</td>
                  <td class="text-right tabular fw-700">${brl(p.revenue)}</td>
                </tr>
              `).join('') : `<tr><td colspan="3" class="text-center text-muted" style="padding:24px">Nenhuma venda registrada</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div class="card" style="margin-top:16px">
      <div class="card-header">
        <h3 class="card-title">Últimas Vendas</h3>
        <button class="btn btn-ghost btn-sm" id="dash-go-sales">Histórico completo</button>
      </div>
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Código</th><th>Data/Hora</th><th>Cliente</th><th>Operador</th><th>Pagamento</th><th class="text-right">Total</th><th>Status</th></tr></thead>
          <tbody>
            ${recent_sales.map(s => `
              <tr>
                <td class="mono fw-700">${esc(s.code)}</td>
                <td class="tabular text-muted">${fmtDateTime(s.created_at)}</td>
                <td>${esc(s.customer_name || 'Consumidor Final')}</td>
                <td>${esc(s.user_name)}</td>
                <td>${esc(formatMethods(s.methods))}</td>
                <td class="text-right tabular fw-700">${brl(s.total)}</td>
                <td>${s.status === 'concluida' ? '<span class="badge badge-success">Concluída</span>' : '<span class="badge badge-danger">Cancelada</span>'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector('#dash-refresh').onclick = () => renderDashboard(container, ctx);
  container.querySelector('#dash-open-pdv').onclick = () => ctx.navigate('pdv');
  container.querySelector('#dash-entry').onclick = () => ctx.navigate('movements', { tab: 'new-entry' });
  container.querySelector('#dash-go-stock').onclick = () => ctx.navigate('products', { stockStatus: 'alert' });
  container.querySelector('#kpi-low-stock').onclick = () => ctx.navigate('products', { stockStatus: 'alert' });
  container.querySelector('#dash-go-reports').onclick = () => ctx.navigate('reports');
  container.querySelector('#dash-go-sales').onclick = () => ctx.navigate('sales');
}
