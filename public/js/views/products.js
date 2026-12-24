import { api } from '../api.js';
import {
  brl, confirmDialog, esc, exportCsv, fmtDateTime, icon, MOV_TYPE_LABELS, num, openModal, parseCsv, toast
} from '../utils.js';
import { renderBarcodeSvg } from '../barcode.js';
import { openCameraScanner } from '../scanner.js';

export async function renderProducts(container, ctx, params = {}) {
  const [categories, suppliers] = await Promise.all([api('/api/categories'), api('/api/suppliers')]);
  let filter = { q: '', category_id: '', supplier_id: '', stock_status: params.stockStatus || '', include_inactive: '0' };
  let products = [];

  container.innerHTML = `
    <div class="toolbar">
      <div class="toolbar-group">
        <div class="search-box">
          ${icon('search', 16)}
          <input id="prod-q" class="input" placeholder="Nome, código de barras ou SKU..." />
        </div>
        <button type="button" class="btn btn-outline btn-sm" id="prod-cam-btn" title="Buscar pela câmera">${icon('camera', 15)}</button>
        <select id="prod-cat" class="select" style="width:auto">
          <option value="">Todas categorias</option>
          ${categories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}
        </select>
        <select id="prod-stock-status" class="select" style="width:auto">
          <option value="" ${!filter.stock_status ? 'selected' : ''}>Todo estoque</option>
          <option value="ok" ${filter.stock_status === 'ok' ? 'selected' : ''}>Normal</option>
          <option value="alert" ${filter.stock_status === 'alert' ? 'selected' : ''}>Baixo ou Zerado</option>
          <option value="low" ${filter.stock_status === 'low' ? 'selected' : ''}>Apenas Baixo</option>
          <option value="out" ${filter.stock_status === 'out' ? 'selected' : ''}>Apenas Zerado</option>
        </select>
        <label class="checkbox-label"><input type="checkbox" id="prod-inactive" /> Inativos</label>
      </div>
      <div class="toolbar-group">
        <input type="file" id="prod-import-file" accept=".csv" style="display:none" />
        <button class="btn btn-outline btn-sm" id="prod-import-btn">${icon('upload', 14)} Importar CSV</button>
        <button class="btn btn-outline btn-sm" id="prod-export-btn">${icon('download', 14)} Exportar CSV</button>
        <button class="btn btn-primary btn-sm" id="prod-new-btn">${icon('plus', 15)} Novo Produto</button>
      </div>
    </div>

    <div class="kpi-grid" id="prod-kpis"></div>

    <div class="card">
      <div class="table-wrap">
        <table class="table">
          <thead>
            <tr>
              <th>Produto</th>
              <th>Código / SKU</th>
              <th>Categoria</th>
              <th class="text-right">Custo</th>
              <th class="text-right">Venda</th>
              <th class="text-right">Margem</th>
              <th class="text-right">Estoque</th>
              <th>Status</th>
              <th class="text-right">Ações</th>
            </tr>
          </thead>
          <tbody id="prod-tbody"></tbody>
        </table>
      </div>
    </div>
  `;

  async function load() {
    const qs = new URLSearchParams(filter).toString();
    products = await api(`/api/products?${qs}`);

    const totalCostVal = products.reduce((s, p) => s + (p.stock > 0 ? p.stock * p.cost_price : 0), 0);
    const totalSaleVal = products.reduce((s, p) => s + (p.stock > 0 ? p.stock * p.sale_price : 0), 0);
    const lowCount = products.filter(p => p.active && p.stock <= p.min_stock).length;
    const outCount = products.filter(p => p.active && p.stock <= 0).length;

    container.querySelector('#prod-kpis').innerHTML = `
      <div class="kpi-card"><div class="kpi-label">Produtos Listados</div><div class="kpi-value">${products.length}</div><div class="kpi-sub">${lowCount} em alerta • ${outCount} zerado(s)</div></div>
      <div class="kpi-card"><div class="kpi-label">Valor em Estoque (Custo)</div><div class="kpi-value">${brl(totalCostVal)}</div><div class="kpi-sub">Capital imobilizado</div></div>
      <div class="kpi-card"><div class="kpi-label">Valor em Estoque (Venda)</div><div class="kpi-value text-primary">${brl(totalSaleVal)}</div><div class="kpi-sub">Lucro potencial: ${brl(totalSaleVal - totalCostVal)}</div></div>
    `;

    const tbody = container.querySelector('#prod-tbody');
    if (!products.length) {
      tbody.innerHTML = `<tr><td colspan="9" class="text-center text-muted" style="padding:36px">Nenhum produto encontrado.</td></tr>`;
      return;
    }

    tbody.innerHTML = products.map(p => {
      const margin = p.sale_price > 0 ? (((p.sale_price - p.cost_price) / p.sale_price) * 100) : 0;
      const statusBadge = !p.active
        ? '<span class="badge badge-neutral">Inativo</span>'
        : p.stock <= 0
          ? '<span class="badge badge-danger">Zerado</span>'
          : p.stock <= p.min_stock
            ? '<span class="badge badge-warning">Baixo</span>'
            : '<span class="badge badge-success">Normal</span>';
      return `
        <tr>
          <td>
            <div class="fw-600">${esc(p.name)}</div>
            ${p.location ? `<div class="text-muted" style="font-size:11px">Local: ${esc(p.location)}</div>` : ''}
          </td>
          <td>
            <div class="mono fw-600">${esc(p.barcode || '—')}</div>
            ${p.sku ? `<div class="text-muted mono" style="font-size:11px">${esc(p.sku)}</div>` : ''}
          </td>
          <td>${p.category_name ? `<span class="badge" style="background:${esc(p.category_color || '#2563eb')}22;color:${esc(p.category_color || '#2563eb')}">${esc(p.category_name)}</span>` : '<span class="text-muted">—</span>'}</td>
          <td class="text-right tabular text-muted">${brl(p.cost_price)}</td>
          <td class="text-right tabular fw-700">${brl(p.sale_price)}${p.promo_price ? `<div class="text-success" style="font-size:11px">Promo: ${brl(p.promo_price)}</div>` : ''}</td>
          <td class="text-right tabular ${margin >= 25 ? 'text-success' : margin < 10 ? 'text-danger' : 'text-warning'} fw-600">${margin.toFixed(1)}%</td>
          <td class="text-right tabular fw-700">${num(p.stock)} <span class="text-muted" style="font-weight:400;font-size:11.5px">${esc(p.unit)}</span></td>
          <td>${statusBadge}</td>
          <td class="text-right" style="white-space:nowrap">
            <button class="btn btn-ghost btn-icon btn-sm" data-lbl="${p.id}" title="Imprimir etiqueta">${icon('barcode', 15)}</button>
            <button class="btn btn-ghost btn-icon btn-sm" data-adj="${p.id}" title="Ajustar estoque">${icon('swap', 15)}</button>
            <button class="btn btn-ghost btn-icon btn-sm" data-kardex="${p.id}" title="Histórico / Kardex">${icon('history', 15)}</button>
            <button class="btn btn-ghost btn-icon btn-sm" data-edit="${p.id}" title="Editar">${icon('edit', 15)}</button>
            ${ctx.user.role === 'admin' && p.active ? `<button class="btn btn-ghost btn-icon btn-sm text-danger" data-del="${p.id}" title="Inativar">${icon('trash', 15)}</button>` : ''}
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => {
      openProductModal(products.find(p => p.id === Number(b.dataset.edit)));
    });
    tbody.querySelectorAll('[data-lbl]').forEach(b => b.onclick = () => {
      const p = products.find(x => x.id === Number(b.dataset.lbl));
      ctx.navigate('labels', { addProducts: [{ product: p, qty: Math.max(1, Math.min(30, Math.round(p.stock) || 1)) }] });
    });
    tbody.querySelectorAll('[data-adj]').forEach(b => b.onclick = () => {
      openAdjustModal(products.find(p => p.id === Number(b.dataset.adj)));
    });
    tbody.querySelectorAll('[data-kardex]').forEach(b => b.onclick = () => {
      openKardexModal(products.find(p => p.id === Number(b.dataset.kardex)));
    });
    tbody.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      const p = products.find(x => x.id === Number(b.dataset.del));
      const ok = await confirmDialog({ title: 'Inativar Produto', message: `Deseja inativar "${p.name}"? Ele não aparecerá mais no PDV.`, confirmText: 'Inativar', danger: true });
      if (!ok) return;
      await api(`/api/products/${p.id}`, { method: 'DELETE' });
      toast('Produto inativado.', 'info');
      load();
    });
  }

  function openProductModal(prod = null) {
    const isEdit = !!prod;
    const initCost = prod ? prod.cost_price : 0;
    const initSale = prod ? prod.sale_price : 0;
    const initMargin = initCost > 0 ? (((initSale - initCost) / initCost) * 100).toFixed(1) : '0.0';

    openModal({
      title: isEdit ? `Editar Produto — ${esc(prod.name)}` : 'Novo Produto',
      size: 'lg',
      bodyHtml: `
        <form id="prod-form">
          <div class="field-row">
            <div class="field"><label class="label">Nome do Produto *</label><input name="name" class="input" required value="${esc(prod?.name || '')}" placeholder="Ex: Refrigerante Cola 2L" /></div>
            <div class="field">
              <label class="label">Código de Barras (EAN-13)</label>
              <div class="input-group">
                <input name="barcode" id="pf-barcode" class="input mono" value="${esc(prod?.barcode || '')}" placeholder="Automático se vazio" />
                <button type="button" class="btn btn-outline btn-sm" id="pf-cam-bc" title="Ler código pela câmera">${icon('camera', 15)}</button>
                <button type="button" class="btn btn-outline btn-sm" id="pf-gen-bc" title="Gerar EAN-13 válido">${icon('barcode', 15)} Gerar</button>
              </div>
            </div>
          </div>

          <div id="pf-bc-preview" style="display:flex;justify-content:center;padding:8px;border:1px dashed var(--border-strong);border-radius:8px;background:#fff;margin-bottom:14px;min-height:52px"></div>

          <div class="field-row-3">
            <div class="field"><label class="label">SKU / Cód. Interno</label><input name="sku" class="input mono" value="${esc(prod?.sku || '')}" placeholder="BEB-001" /></div>
            <div class="field">
              <label class="label">Categoria</label>
              <select name="category_id" class="select">
                <option value="">Sem categoria</option>
                ${categories.map(c => `<option value="${c.id}" ${prod?.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field">
              <label class="label">Fornecedor</label>
              <select name="supplier_id" class="select">
                <option value="">Sem fornecedor</option>
                ${suppliers.map(s => `<option value="${s.id}" ${prod?.supplier_id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="field-row-4">
            <div class="field"><label class="label">Preço de Custo (R$)</label><input name="cost_price" id="pf-cost" type="number" step="0.01" min="0" class="input tabular" value="${initCost}" /></div>
            <div class="field"><label class="label">Markup / Lucro (%)</label><input id="pf-margin" type="number" step="0.1" class="input tabular" value="${initMargin}" /></div>
            <div class="field"><label class="label">Preço de Venda (R$) *</label><input name="sale_price" id="pf-sale" type="number" step="0.01" min="0" class="input tabular fw-700" required value="${initSale}" /></div>
            <div class="field"><label class="label">Preço Promoção (R$)</label><input name="promo_price" type="number" step="0.01" min="0" class="input tabular" value="${prod?.promo_price ?? ''}" placeholder="Opcional" /></div>
          </div>

          <div class="field-row-4">
            <div class="field">
              <label class="label">Unidade</label>
              <select name="unit" class="select">
                ${['UN', 'KG', 'G', 'L', 'ML', 'M', 'CX', 'PCT', 'FD'].map(u => `<option value="${u}" ${(prod?.unit || 'UN') === u ? 'selected' : ''}>${u}</option>`).join('')}
              </select>
            </div>
            ${!isEdit ? `<div class="field"><label class="label">Estoque Inicial</label><input name="stock" type="number" step="any" class="input tabular" value="0" /></div>` : `<div class="field"><label class="label">Estoque Atual</label><input class="input tabular" value="${num(prod.stock)}" disabled /></div>`}
            <div class="field"><label class="label">Estoque Mínimo</label><input name="min_stock" type="number" step="any" min="0" class="input tabular" value="${prod?.min_stock ?? 5}" /></div>
            <div class="field"><label class="label">Localização</label><input name="location" class="input" value="${esc(prod?.location || '')}" placeholder="Ex: Corredor A2" /></div>
          </div>

          <div class="field-row">
            <div class="field" style="margin:0"><label class="label">NCM</label><input name="ncm" class="input mono" value="${esc(prod?.ncm || '')}" placeholder="Opcional" /></div>
            <div class="field" style="margin:0"><label class="label">Descrição / Observação</label><input name="description" class="input" value="${esc(prod?.description || '')}" /></div>
          </div>
          ${isEdit ? `<div style="margin-top:12px"><label class="checkbox-label"><input type="checkbox" name="active" ${prod.active ? 'checked' : ''} /> Produto ativo no PDV</label></div>` : ''}
        </form>
      `,
      footerHtml: `
        <button class="btn btn-outline" data-modal-close>Cancelar</button>
        <button class="btn btn-primary" id="pf-save">${icon('check', 15)} ${isEdit ? 'Salvar Alterações' : 'Cadastrar Produto'}</button>
      `,
      onMount: (el, close) => {
        const bcInp = el.querySelector('#pf-barcode');
        const bcPrev = el.querySelector('#pf-bc-preview');
        const costInp = el.querySelector('#pf-cost');
        const marInp = el.querySelector('#pf-margin');
        const saleInp = el.querySelector('#pf-sale');

        const drawBc = () => {
          const v = bcInp.value.trim();
          bcPrev.innerHTML = v
            ? renderBarcodeSvg(v, 'AUTO', { height: 38, fontSize: 11 })
            : `<span style="color:#64748b;font-size:12px;align-self:center">Clique em "Gerar" ou deixe vazio para gerar EAN-13 automático</span>`;
        };
        bcInp.oninput = drawBc;
        drawBc();

        el.querySelector('#pf-cam-bc').onclick = () => {
          openCameraScanner({
            title: 'Capturar Código de Barras',
            continuous: false,
            allowContinuousToggle: false,
            onScan: (code) => {
              bcInp.value = code;
              drawBc();
              toast(`Código capturado: ${code}`, 'success');
              return 'Capturado!';
            }
          });
        };

        el.querySelector('#pf-gen-bc').onclick = async () => {
          const { barcode } = await api('/api/products/generate-barcode');
          bcInp.value = barcode;
          drawBc();
        };

        costInp.oninput = () => {
          const c = Number(costInp.value) || 0;
          const m = Number(marInp.value) || 0;
          if (c > 0 && m > 0) saleInp.value = (c * (1 + m / 100)).toFixed(2);
        };
        marInp.oninput = () => {
          const c = Number(costInp.value) || 0;
          const m = Number(marInp.value) || 0;
          if (c > 0) saleInp.value = (c * (1 + m / 100)).toFixed(2);
        };
        saleInp.oninput = () => {
          const c = Number(costInp.value) || 0;
          const s = Number(saleInp.value) || 0;
          if (c > 0 && s > 0) marInp.value = (((s - c) / c) * 100).toFixed(1);
        };

        el.querySelector('#pf-save').onclick = async () => {
          const fd = new FormData(el.querySelector('#prod-form'));
          const body = Object.fromEntries(fd.entries());
          if (isEdit) body.active = el.querySelector('[name="active"]').checked ? 1 : 0;
          if (!body.name.trim()) return toast('Informe o nome do produto.', 'warning');
          try {
            if (isEdit) {
              await api(`/api/products/${prod.id}`, { method: 'PUT', body });
              toast('Produto atualizado!', 'success');
            } else {
              await api('/api/products', { method: 'POST', body });
              toast('Produto cadastrado!', 'success');
            }
            close();
            load();
          } catch (err) {
            toast(err.message, 'error');
          }
        };
      }
    });
  }

  function openAdjustModal(prod) {
    openModal({
      title: `Ajustar Estoque — ${esc(prod.name)}`,
      size: 'sm',
      bodyHtml: `
        <div style="padding:10px 12px;border-radius:8px;background:var(--surface-2);border:1px solid var(--border);margin-bottom:14px">
          Estoque atual: <strong>${num(prod.stock)} ${esc(prod.unit)}</strong>
        </div>
        <div class="field">
          <label class="label">Operação</label>
          <select id="adj-mode" class="select">
            <option value="add">Somar ao estoque (Entrada)</option>
            <option value="sub">Subtrair do estoque (Saída / Perda)</option>
            <option value="set">Definir saldo exato (Inventário)</option>
          </select>
        </div>
        <div class="field">
          <label class="label">Quantidade (${esc(prod.unit)})</label>
          <input id="adj-qty" type="number" step="any" min="0" class="input input-lg tabular" value="1" />
        </div>
        <div class="field" style="margin:0">
          <label class="label">Motivo / Justificativa</label>
          <input id="adj-reason" class="input" placeholder="Ex: Contagem física, avaria, reposição..." />
        </div>
      `,
      footerHtml: `<button class="btn btn-outline" data-modal-close>Cancelar</button><button class="btn btn-primary" id="adj-save">Confirmar Ajuste</button>`,
      onMount: (el, close) => {
        el.querySelector('#adj-save').onclick = async () => {
          try {
            await api(`/api/products/${prod.id}/adjust-stock`, {
              method: 'POST',
              body: {
                mode: el.querySelector('#adj-mode').value,
                quantity: Number(el.querySelector('#adj-qty').value),
                reason: el.querySelector('#adj-reason').value.trim()
              }
            });
            toast('Estoque atualizado!', 'success');
            close(); load();
          } catch (err) { toast(err.message, 'error'); }
        };
      }
    });
  }

  async function openKardexModal(prod) {
    const rows = await api(`/api/products/${prod.id}/kardex`);
    const typeBadge = (t) => {
      if (t === 'entrada' || t === 'cancelamento') return `<span class="badge badge-success">${MOV_TYPE_LABELS[t]}</span>`;
      if (t === 'saida' || t === 'venda') return `<span class="badge badge-danger">${MOV_TYPE_LABELS[t]}</span>`;
      return `<span class="badge badge-info">${MOV_TYPE_LABELS[t]}</span>`;
    };
    openModal({
      title: `Kardex — ${esc(prod.name)}`,
      size: 'xl',
      bodyHtml: `
        <div style="display:flex;gap:20px;margin-bottom:14px;flex-wrap:wrap">
          <div><span class="label">Código:</span> <strong class="mono">${esc(prod.barcode || '—')}</strong></div>
          <div><span class="label">Estoque Atual:</span> <strong>${num(prod.stock)} ${esc(prod.unit)}</strong></div>
          <div><span class="label">Custo:</span> <strong>${brl(prod.cost_price)}</strong></div>
          <div><span class="label">Venda:</span> <strong>${brl(prod.sale_price)}</strong></div>
        </div>
        <div class="table-wrap">
          <table class="table">
            <thead><tr><th>Data/Hora</th><th>Tipo</th><th class="text-right">Qtd.</th><th class="text-right">Anterior</th><th class="text-right">Novo</th><th>Motivo / Ref.</th><th>Operador</th></tr></thead>
            <tbody>
              ${rows.length ? rows.map(r => `
                <tr>
                  <td class="tabular text-muted">${fmtDateTime(r.created_at)}</td>
                  <td>${typeBadge(r.type)}</td>
                  <td class="text-right tabular fw-700 ${r.quantity >= 0 ? 'text-success' : 'text-danger'}">${r.quantity > 0 ? '+' : ''}${num(r.quantity)}</td>
                  <td class="text-right tabular text-muted">${num(r.previous_stock)}</td>
                  <td class="text-right tabular fw-700">${num(r.new_stock)}</td>
                  <td>${esc(r.reason)}${r.document_ref ? ` <span class="mono text-muted">(${esc(r.document_ref)})</span>` : ''}${r.sale_code ? ` <span class="mono text-primary">${esc(r.sale_code)}</span>` : ''}</td>
                  <td>${esc(r.user_name)}</td>
                </tr>
              `).join('') : '<tr><td colspan="7" class="text-center text-muted" style="padding:24px">Sem movimentações registradas.</td></tr>'}
            </tbody>
          </table>
        </div>
      `,
      footerHtml: `<button class="btn btn-outline" data-modal-close>Fechar</button>`
    });
  }

  container.querySelector('#prod-q').oninput = e => { filter.q = e.target.value; load(); };
  container.querySelector('#prod-cam-btn').onclick = () => {
    openCameraScanner({
      title: 'Buscar Produto pela Câmera',
      continuous: false,
      allowContinuousToggle: false,
      onScan: (code) => {
        filter.q = code;
        container.querySelector('#prod-q').value = code;
        load();
        toast(`Buscando: ${code}`, 'info', 1800);
        return 'Buscando...';
      }
    });
  };
  container.querySelector('#prod-cat').onchange = e => { filter.category_id = e.target.value; load(); };
  container.querySelector('#prod-stock-status').onchange = e => { filter.stock_status = e.target.value; load(); };
  container.querySelector('#prod-inactive').onchange = e => { filter.include_inactive = e.target.checked ? '1' : '0'; load(); };
  container.querySelector('#prod-new-btn').onclick = () => openProductModal(null);

  container.querySelector('#prod-export-btn').onclick = () => {
    exportCsv('produtos-estoque.csv',
      ['sku', 'barcode', 'name', 'category', 'unit', 'cost_price', 'sale_price', 'promo_price', 'stock', 'min_stock', 'location', 'ncm'],
      products.map(p => [p.sku || '', p.barcode || '', p.name, p.category_name || '', p.unit, p.cost_price.toFixed(2), p.sale_price.toFixed(2), p.promo_price ?? '', p.stock, p.min_stock, p.location || '', p.ncm || ''])
    );
  };

  const fileInp = container.querySelector('#prod-import-file');
  container.querySelector('#prod-import-btn').onclick = () => fileInp.click();
  fileInp.onchange = async () => {
    const f = fileInp.files[0];
    if (!f) return;
    try {
      const text = await f.text();
      const rows = parseCsv(text);
      const mapped = rows.map(r => ({
        name: r.name || r.nome || r.produto,
        barcode: r.barcode || r.codigo || r.ean || '',
        sku: r.sku || '',
        category: r.category || r.categoria || '',
        unit: r.unit || r.unidade || 'UN',
        cost_price: Number(String(r.cost_price || r.custo || 0).replace(',', '.')),
        sale_price: Number(String(r.sale_price || r.venda || r.preco || 0).replace(',', '.')),
        stock: Number(String(r.stock || r.estoque || 0).replace(',', '.')),
        min_stock: Number(String(r.min_stock || r.minimo || 0).replace(',', '.')),
        location: r.location || r.local || '',
        ncm: r.ncm || ''
      })).filter(x => x.name);
      if (!mapped.length) return toast('CSV vazio ou sem coluna "name"/"nome".', 'warning');
      const res = await api('/api/products/import', { method: 'POST', body: { items: mapped } });
      toast(`Importado! ${res.created} novo(s), ${res.updated} atualizado(s).`, 'success');
      load();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      fileInp.value = '';
    }
  };

  await load();
}
