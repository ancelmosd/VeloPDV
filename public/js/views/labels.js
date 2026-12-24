import { api } from '../api.js';
import { brl, esc, icon, num, toast } from '../utils.js';
import { buildLabelSheetsHtml, LABEL_TEMPLATES, printLabels } from '../print.js';

// Mantém a fila de impressão ao trocar de tela
const labelQueue = [];
const labelOpts = {
  template: 'a4_3x10',
  barcodeType: 'AUTO',
  showStore: true,
  showName: true,
  showPrice: true,
  showSku: false,
  showCodeText: true,
  showBorder: true,
  skipFirst: 0,
  fontScale: 1
};

export async function renderLabels(container, ctx, params = {}) {
  const products = await api('/api/products');

  if (Array.isArray(params.addProducts) && params.addProducts.length) {
    for (const item of params.addProducts) {
      const fullProd = products.find(p => p.id === (item.product?.id || item.product_id)) || item.product;
      if (!fullProd) continue;
      const existing = labelQueue.find(q => q.product.id === fullProd.id);
      if (existing) existing.qty = Number(item.qty) || 1;
      else labelQueue.push({ product: fullProd, qty: Math.max(1, Number(item.qty) || 1) });
    }
  } else if (labelQueue.length === 0 && products.length > 0) {
    // Pré-carrega 4 exemplos para o preview ficar imediatamente útil
    products.slice(0, 4).forEach(p => labelQueue.push({ product: p, qty: 2 }));
  }

  container.innerHTML = `
    <div class="labels-layout">
      <!-- PAINEL ESQUERDO: Configurações & Fila -->
      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Modelo &amp; Layout</h3>
          </div>
          <div class="card-body">
            <div class="field">
              <label class="label">Formato da Folha / Etiqueta</label>
              <select id="lbl-tpl" class="select">
                ${Object.values(LABEL_TEMPLATES).map(t => `<option value="${t.id}" ${labelOpts.template === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
              </select>
            </div>
            <div class="field-row">
              <div class="field">
                <label class="label">Tipo do Código</label>
                <select id="lbl-bctype" class="select">
                  <option value="AUTO" ${labelOpts.barcodeType === 'AUTO' ? 'selected' : ''}>Automático (EAN-13 / 128)</option>
                  <option value="EAN13" ${labelOpts.barcodeType === 'EAN13' ? 'selected' : ''}>EAN-13</option>
                  <option value="EAN8" ${labelOpts.barcodeType === 'EAN8' ? 'selected' : ''}>EAN-8</option>
                  <option value="CODE128" ${labelOpts.barcodeType === 'CODE128' ? 'selected' : ''}>CODE-128</option>
                </select>
              </div>
              <div class="field" id="lbl-skip-wrap">
                <label class="label">Pular primeiras (A4)</label>
                <input id="lbl-skip" type="number" min="0" max="29" class="input tabular" value="${labelOpts.skipFirst}" />
              </div>
            </div>
            <div class="field">
              <label class="label">Escala do Texto: <span id="lbl-scale-val">${Math.round(labelOpts.fontScale * 100)}%</span></label>
              <input id="lbl-scale" type="range" min="0.8" max="1.35" step="0.05" value="${labelOpts.fontScale}" style="width:100%" />
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
              <label class="checkbox-label"><input type="checkbox" id="lbl-opt-store" ${labelOpts.showStore ? 'checked' : ''} /> Nome da loja</label>
              <label class="checkbox-label"><input type="checkbox" id="lbl-opt-name" ${labelOpts.showName ? 'checked' : ''} /> Nome produto</label>
              <label class="checkbox-label"><input type="checkbox" id="lbl-opt-price" ${labelOpts.showPrice ? 'checked' : ''} /> Preço venda</label>
              <label class="checkbox-label"><input type="checkbox" id="lbl-opt-sku" ${labelOpts.showSku ? 'checked' : ''} /> Mostrar SKU</label>
              <label class="checkbox-label"><input type="checkbox" id="lbl-opt-text" ${labelOpts.showCodeText ? 'checked' : ''} /> Números abaixo</label>
              <label class="checkbox-label"><input type="checkbox" id="lbl-opt-border" ${labelOpts.showBorder ? 'checked' : ''} /> Borda de corte</label>
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Adicionar Produtos</h3>
            <div style="display:flex;gap:4px">
              <button class="btn btn-ghost btn-sm" id="lbl-fill-low" title="Adicionar produtos com estoque baixo">+ Est. Baixo</button>
              <button class="btn btn-ghost btn-sm text-danger" id="lbl-clear">Limpar</button>
            </div>
          </div>
          <div class="card-body" style="padding:12px">
            <div class="search-box" style="min-width:0;margin-bottom:8px">
              ${icon('search', 15)}
              <input id="lbl-search" class="input" placeholder="Buscar produto para adicionar..." />
            </div>
            <div id="lbl-picker" style="max-height:150px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;margin-bottom:12px"></div>

            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
              <span class="label">Fila de Impressão</span>
              <span class="badge badge-primary" id="lbl-total-count">0 etiqueta(s)</span>
            </div>
            <div id="lbl-queue" style="max-height:240px;overflow-y:auto;display:flex;flex-direction:column;gap:6px"></div>

            <button class="btn btn-primary btn-lg btn-block" id="lbl-print-btn" style="margin-top:12px">
              ${icon('print', 18)} Imprimir Etiquetas
            </button>
          </div>
        </div>
      </div>

      <!-- PAINEL DIREITO: Preview Real -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Pré-visualização em Escala Real</h3>
          <span class="badge badge-neutral" id="lbl-pages-info">0 folha(s)</span>
        </div>
        <div class="label-preview-stage" id="lbl-preview"></div>
      </div>
    </div>
  `;

  const picker = container.querySelector('#lbl-picker');
  const queueEl = container.querySelector('#lbl-queue');
  const previewEl = container.querySelector('#lbl-preview');

  function renderPicker(q = '') {
    const term = q.trim().toLowerCase();
    const list = products.filter(p => !term || p.name.toLowerCase().includes(term) || (p.barcode || '').includes(term) || (p.sku || '').toLowerCase().includes(term)).slice(0, 25);
    picker.innerHTML = list.map(p => `
      <div style="padding:7px 10px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;font-size:12.5px">
        <div style="min-width:0;padding-right:8px">
          <div class="fw-600" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</div>
          <div class="text-muted mono" style="font-size:11px">${esc(p.barcode || p.sku || '')} • ${brl(p.sale_price)}</div>
        </div>
        <button class="btn btn-outline btn-sm" data-add="${p.id}">+</button>
      </div>
    `).join('') || `<div class="text-center text-muted" style="padding:12px;font-size:12px">Nenhum produto</div>`;
    picker.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
      const prod = products.find(p => p.id === Number(b.dataset.add));
      const ex = labelQueue.find(x => x.product.id === prod.id);
      if (ex) ex.qty += 1;
      else labelQueue.push({ product: prod, qty: 1 });
      renderAll();
    });
  }

  function renderQueueAndPreview() {
    const totalLabels = labelQueue.reduce((s, it) => s + (Number(it.qty) || 0), 0);
    const tpl = LABEL_TEMPLATES[labelOpts.template] || LABEL_TEMPLATES.a4_3x10;
    const perPage = tpl.cols * tpl.rows;
    const skip = tpl.isThermal ? 0 : Number(labelOpts.skipFirst || 0);
    const totalPages = totalLabels ? Math.ceil((totalLabels + skip) / perPage) : 0;

    container.querySelector('#lbl-total-count').textContent = `${totalLabels} etiqueta(s)`;
    container.querySelector('#lbl-pages-info').textContent = `${totalPages} ${tpl.isThermal ? 'etiqueta(s) térmica(s)' : 'folha(s) A4'}`;
    container.querySelector('#lbl-skip-wrap').style.opacity = tpl.isThermal ? '0.45' : '1';
    container.querySelector('#lbl-print-btn').disabled = totalLabels === 0;

    queueEl.innerHTML = labelQueue.length ? labelQueue.map((it, i) => `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border:1px solid var(--border);border-radius:8px;background:var(--surface-2)">
        <div style="min-width:0;flex:1">
          <div class="fw-600" style="font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(it.product.name)}</div>
          <div class="text-muted mono" style="font-size:11px">${esc(it.product.barcode || '')} • ${brl(it.product.sale_price)}</div>
        </div>
        <input type="number" min="1" max="500" value="${it.qty}" data-qidx="${i}" class="input tabular" style="width:62px;padding:5px 7px;text-align:center" />
        <button class="btn btn-ghost btn-icon btn-sm text-danger" data-qrm="${i}">${icon('x', 14)}</button>
      </div>
    `).join('') : `<div class="text-center text-muted" style="padding:14px;font-size:12.5px">Adicione produtos acima para gerar etiquetas</div>`;

    queueEl.querySelectorAll('[data-qidx]').forEach(inp => inp.onchange = () => {
      labelQueue[Number(inp.dataset.qidx)].qty = Math.max(1, Number(inp.value) || 1);
      renderQueueAndPreview();
    });
    queueEl.querySelectorAll('[data-qrm]').forEach(b => b.onclick = () => {
      labelQueue.splice(Number(b.dataset.qrm), 1);
      renderQueueAndPreview();
    });

    if (!totalLabels) {
      previewEl.innerHTML = `<div class="empty-state" style="color:#475569">${icon('barcode', 44)}<h4>Fila vazia</h4><p>Adicione produtos ao lado para visualizar as etiquetas</p></div>`;
      return;
    }

    // Limita preview visual na tela a 3 páginas para não pesar o DOM (impressão envia TODAS)
    const previewHtml = buildLabelSheetsHtml(labelQueue, labelOpts, ctx.settings.store_name || '');
    previewEl.innerHTML = previewHtml;
  }

  function renderAll() {
    renderQueueAndPreview();
  }

  // Bindings
  container.querySelector('#lbl-search').oninput = e => renderPicker(e.target.value);
  container.querySelector('#lbl-tpl').onchange = e => { labelOpts.template = e.target.value; renderAll(); };
  container.querySelector('#lbl-bctype').onchange = e => { labelOpts.barcodeType = e.target.value; renderAll(); };
  container.querySelector('#lbl-skip').oninput = e => { labelOpts.skipFirst = Math.max(0, Number(e.target.value) || 0); renderAll(); };
  container.querySelector('#lbl-scale').oninput = e => {
    labelOpts.fontScale = Number(e.target.value) || 1;
    container.querySelector('#lbl-scale-val').textContent = `${Math.round(labelOpts.fontScale * 100)}%`;
    renderAll();
  };
  container.querySelector('#lbl-opt-store').onchange = e => { labelOpts.showStore = e.target.checked; renderAll(); };
  container.querySelector('#lbl-opt-name').onchange = e => { labelOpts.showName = e.target.checked; renderAll(); };
  container.querySelector('#lbl-opt-price').onchange = e => { labelOpts.showPrice = e.target.checked; renderAll(); };
  container.querySelector('#lbl-opt-sku').onchange = e => { labelOpts.showSku = e.target.checked; renderAll(); };
  container.querySelector('#lbl-opt-text').onchange = e => { labelOpts.showCodeText = e.target.checked; renderAll(); };
  container.querySelector('#lbl-opt-border').onchange = e => { labelOpts.showBorder = e.target.checked; renderAll(); };

  container.querySelector('#lbl-fill-low').onclick = () => {
    const low = products.filter(p => p.stock <= p.min_stock);
    if (!low.length) return toast('Nenhum produto com estoque baixo.', 'info');
    low.forEach(p => {
      if (!labelQueue.some(q => q.product.id === p.id)) labelQueue.push({ product: p, qty: 2 });
    });
    renderAll();
    toast(`${low.length} produto(s) adicionado(s)!`, 'success');
  };
  container.querySelector('#lbl-clear').onclick = () => { labelQueue.length = 0; renderAll(); };
  container.querySelector('#lbl-print-btn').onclick = () => {
    if (!labelQueue.length) return;
    printLabels(labelQueue, labelOpts, ctx.settings.store_name || '');
  };

  renderPicker('');
  renderAll();
}
