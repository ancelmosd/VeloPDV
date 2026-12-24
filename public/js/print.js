// Impressão de Cupom Não-Fiscal (58mm/80mm/A4) e Etiquetas com Código de Barras

import { brl, esc, fmtDateTime, METHOD_LABELS, num, openModal, icon } from './utils.js';
import { renderBarcodeSvg } from './barcode.js';

export function buildReceiptHtml(sale, settings, width = '80mm') {
  const storeName = settings.store_name || 'VeloPDV';
  const isA4 = width === 'A4';
  const itemsRows = (sale.items || []).map(it => {
    const qtyStr = `${num(it.quantity)} ${esc(it.unit)}`;
    if (isA4) {
      return `<tr>
        <td>${esc(it.product_name)}<div style="font-size:11px;color:#555">${esc(it.product_barcode || it.product_sku || '')}</div></td>
        <td class="r">${qtyStr}</td>
        <td class="r">${brl(it.unit_price)}</td>
        <td class="r">${it.discount > 0 ? '-' + brl(it.discount) : '—'}</td>
        <td class="r"><strong>${brl(it.total)}</strong></td>
      </tr>`;
    }
    return `
      <tr><td colspan="3" style="padding-top:3px;font-weight:700">${esc(it.product_name)}</td></tr>
      <tr>
        <td style="padding-bottom:2px">${qtyStr} x ${brl(it.unit_price)}${it.discount > 0 ? ` (-${brl(it.discount)})` : ''}</td>
        <td></td>
        <td class="r" style="padding-bottom:2px">${brl(it.total)}</td>
      </tr>`;
  }).join('');

  const payRows = (sale.payments || []).map(p => {
    const label = METHOD_LABELS[p.method] || p.method;
    const extra = p.method === 'credito' && p.installments > 1 ? ` (${p.installments}x)` : '';
    return `<div class="receipt-row"><span>${esc(label + extra)}</span><span>${brl(p.amount)}</span></div>`;
  }).join('');

  const footerLines = String(settings.receipt_footer || 'Obrigado pela preferência!')
    .split('\n').map(l => `<div>${esc(l)}</div>`).join('');

  return `
    <div class="receipt-box w-${esc(width)}">
      <div class="receipt-center">
        <div style="font-weight:900;font-size:${isA4 ? '18px' : '14px'}">${esc(storeName)}</div>
        ${settings.store_cnpj ? `<div>CNPJ: ${esc(settings.store_cnpj)}${settings.store_ie ? ' | IE: ' + esc(settings.store_ie) : ''}</div>` : ''}
        ${settings.store_address ? `<div>${esc(settings.store_address)}</div>` : ''}
        ${settings.store_phone ? `<div>Tel: ${esc(settings.store_phone)}</div>` : ''}
      </div>
      <div class="receipt-sep"></div>
      <div class="receipt-center" style="font-weight:700">CUPOM NÃO FISCAL</div>
      <div class="receipt-row"><span>Venda: <strong>${esc(sale.code)}</strong></span><span>${fmtDateTime(sale.created_at)}</span></div>
      <div class="receipt-row"><span>Operador: ${esc(sale.user_name || '—')}</span>${sale.status === 'cancelada' ? '<strong style="color:#dc2626">CANCELADA</strong>' : ''}</div>
      ${sale.customer_name ? `<div>Cliente: ${esc(sale.customer_name)}</div>` : ''}
      ${sale.customer_doc ? `<div>CPF/CNPJ: ${esc(sale.customer_doc)}</div>` : ''}
      <div class="receipt-sep"></div>
      <table class="receipt-table">
        ${isA4 ? '<thead><tr><th>Produto</th><th class="r">Qtd</th><th class="r">Unit.</th><th class="r">Desc.</th><th class="r">Total</th></tr></thead>' : ''}
        <tbody>${itemsRows}</tbody>
      </table>
      <div class="receipt-sep"></div>
      <div class="receipt-row"><span>Subtotal</span><span>${brl(sale.subtotal)}</span></div>
      ${sale.discount > 0 ? `<div class="receipt-row"><span>Desconto</span><span>- ${brl(sale.discount)}</span></div>` : ''}
      ${sale.surcharge > 0 ? `<div class="receipt-row"><span>Acréscimo</span><span>+ ${brl(sale.surcharge)}</span></div>` : ''}
      <div class="receipt-row" style="font-weight:900;font-size:${isA4 ? '16px' : '14px'};margin-top:3px"><span>TOTAL</span><span>${brl(sale.total)}</span></div>
      <div class="receipt-sep"></div>
      <div style="font-weight:700;margin-bottom:2px">PAGAMENTO</div>
      ${payRows}
      ${sale.change_amount > 0 ? `<div class="receipt-row" style="font-weight:700"><span>Troco</span><span>${brl(sale.change_amount)}</span></div>` : ''}
      <div class="receipt-sep"></div>
      <div class="receipt-center" style="margin-top:4px">${footerLines}</div>
    </div>
  `;
}

function setPrintPageRule(cssText) {
  let styleEl = document.getElementById('dynamic-print-page');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'dynamic-print-page';
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = cssText;
}

export function printReceipt(sale, settings, width = null) {
  const w = width || settings.receipt_width || '80mm';
  const root = document.getElementById('print-root');
  root.innerHTML = buildReceiptHtml(sale, settings, w);
  if (w === 'A4') {
    setPrintPageRule('@page { size: A4 portrait; margin: 12mm; }');
  } else {
    setPrintPageRule(`@page { size: ${w} auto; margin: 2mm; }`);
  }
  setTimeout(() => window.print(), 80);
}

export function openReceiptModal(sale, settings) {
  let width = settings.receipt_width || '80mm';
  openModal({
    title: `Cupom — ${esc(sale.code)}`,
    size: 'md',
    bodyHtml: `
      <div style="display:flex;justify-content:center;gap:6px;margin-bottom:14px">
        <button class="btn btn-sm ${width === '58mm' ? 'btn-primary' : 'btn-outline'}" data-w="58mm">Térmica 58mm</button>
        <button class="btn btn-sm ${width === '80mm' ? 'btn-primary' : 'btn-outline'}" data-w="80mm">Térmica 80mm</button>
        <button class="btn btn-sm ${width === 'A4' ? 'btn-primary' : 'btn-outline'}" data-w="A4">Folha A4</button>
      </div>
      <div id="receipt-preview-area">${buildReceiptHtml(sale, settings, width)}</div>
    `,
    footerHtml: `
      <button type="button" class="btn btn-outline" data-modal-close>Fechar</button>
      <button type="button" class="btn btn-primary" data-print-now>${icon('print', 16)} Imprimir Cupom</button>
    `,
    onMount: (el) => {
      el.querySelectorAll('[data-w]').forEach(btn => {
        btn.addEventListener('click', () => {
          width = btn.dataset.w;
          el.querySelectorAll('[data-w]').forEach(b => {
            b.classList.toggle('btn-primary', b.dataset.w === width);
            b.classList.toggle('btn-outline', b.dataset.w !== width);
          });
          el.querySelector('#receipt-preview-area').innerHTML = buildReceiptHtml(sale, settings, width);
        });
      });
      el.querySelector('[data-print-now]').addEventListener('click', () => printReceipt(sale, settings, width));
    }
  });
}

// ===== MODELOS DE ETIQUETAS =====
export const LABEL_TEMPLATES = {
  a4_3x10: {
    id: 'a4_3x10', name: 'A4 — Pimaco 3×10 (30 etiquetas)',
    pageW: 210, pageH: 297, cols: 3, rows: 10,
    padTop: 12.7, padBottom: 12.7, padLeft: 4.8, padRight: 4.8,
    gapX: 2.5, gapY: 0,
    labelW: 66.7, labelH: 25.4,
    barcodeH: 28, fontName: 7.5, fontPrice: 10.5
  },
  a4_3x8: {
    id: 'a4_3x8', name: 'A4 — Pimaco 3×8 (24 etiquetas)',
    pageW: 210, pageH: 297, cols: 3, rows: 8,
    padTop: 12.7, padBottom: 12.7, padLeft: 7, padRight: 7,
    gapX: 3, gapY: 1,
    labelW: 63.5, labelH: 33.9,
    barcodeH: 34, fontName: 8.5, fontPrice: 12
  },
  a4_2x7: {
    id: 'a4_2x7', name: 'A4 — Gôndola 2×7 (14 grandes)',
    pageW: 210, pageH: 297, cols: 2, rows: 7,
    padTop: 14, padBottom: 14, padLeft: 7, padRight: 7,
    gapX: 4, gapY: 2,
    labelW: 96, labelH: 36.5,
    barcodeH: 38, fontName: 10, fontPrice: 15
  },
  thermal_100x50: {
    id: 'thermal_100x50', name: 'Térmica / Rolo 100×50 mm',
    pageW: 100, pageH: 50, cols: 1, rows: 1,
    padTop: 2, padBottom: 2, padLeft: 3, padRight: 3,
    gapX: 0, gapY: 0,
    labelW: 94, labelH: 46,
    barcodeH: 44, fontName: 11, fontPrice: 18, isThermal: true
  },
  thermal_60x40: {
    id: 'thermal_60x40', name: 'Térmica / Rolo 60×40 mm',
    pageW: 60, pageH: 40, cols: 1, rows: 1,
    padTop: 1.5, padBottom: 1.5, padLeft: 2, padRight: 2,
    gapX: 0, gapY: 0,
    labelW: 56, labelH: 37,
    barcodeH: 34, fontName: 8.5, fontPrice: 13.5, isThermal: true
  },
  thermal_50x30: {
    id: 'thermal_50x30', name: 'Térmica / Rolo 50×30 mm',
    pageW: 50, pageH: 30, cols: 1, rows: 1,
    padTop: 1, padBottom: 1, padLeft: 1.5, padRight: 1.5,
    gapX: 0, gapY: 0,
    labelW: 47, labelH: 28,
    barcodeH: 26, fontName: 7.5, fontPrice: 11, isThermal: true
  },
  thermal_40x25: {
    id: 'thermal_40x25', name: 'Térmica / Rolo 40×25 mm',
    pageW: 40, pageH: 25, cols: 1, rows: 1,
    padTop: 1, padBottom: 1, padLeft: 1.5, padRight: 1.5,
    gapX: 0, gapY: 0,
    labelW: 37, labelH: 23,
    barcodeH: 22, fontName: 6.5, fontPrice: 9.5, isThermal: true
  }
};

export function buildLabelSheetsHtml(items, opts, storeName = '') {
  const tpl = LABEL_TEMPLATES[opts.template] || LABEL_TEMPLATES.a4_3x10;
  const perPage = tpl.cols * tpl.rows;
  const skip = tpl.isThermal ? 0 : Math.max(0, Math.min(perPage - 1, Number(opts.skipFirst || 0)));

  const cells = [];
  for (let i = 0; i < skip; i++) cells.push(null);
  for (const it of items) {
    const qty = Math.max(1, Number(it.qty) || 1);
    for (let k = 0; k < qty; k++) cells.push(it.product);
  }
  if (!cells.length) return '';

  const pages = [];
  for (let i = 0; i < cells.length; i += perPage) {
    pages.push(cells.slice(i, i + perPage));
  }

  const fontScale = Number(opts.fontScale || 1);
  return pages.map(pageCells => {
    while (pageCells.length < perPage) pageCells.push(null);
    const cellHtml = pageCells.map(p => {
      if (!p) return `<div class="label-cell"></div>`;
      const hasPromo = p.promo_price && Number(p.promo_price) > 0 && Number(p.promo_price) < Number(p.sale_price);
      const priceToShow = hasPromo ? p.promo_price : p.sale_price;
      const svg = renderBarcodeSvg(p.barcode || p.sku || String(p.id), opts.barcodeType || 'AUTO', {
        height: tpl.barcodeH,
        showText: opts.showCodeText !== false,
        fontSize: tpl.isThermal ? 9.5 : 10
      });
      return `
        <div class="label-cell ${opts.showBorder ? 'with-border' : ''}">
          ${opts.showStore && storeName ? `<div class="label-store">${esc(storeName)}</div>` : ''}
          ${opts.showName ? `<div class="label-name" style="font-size:${(tpl.fontName * fontScale).toFixed(1)}pt">${esc(p.name)}</div>` : ''}
          ${opts.showPrice ? `<div class="label-price-row">
            ${hasPromo ? `<span class="label-price-old">${brl(p.sale_price)}</span>` : ''}
            <span class="label-price" style="font-size:${(tpl.fontPrice * fontScale).toFixed(1)}pt">${brl(priceToShow)}</span>
          </div>` : ''}
          ${opts.showSku && p.sku ? `<div class="label-sku">SKU: ${esc(p.sku)}</div>` : ''}
          <div class="label-barcode-wrap">${svg}</div>
        </div>
      `;
    }).join('');

    return `
      <div class="label-sheet" style="width:${tpl.pageW}mm;height:${tpl.pageH}mm;padding:${tpl.padTop}mm ${tpl.padRight}mm ${tpl.padBottom}mm ${tpl.padLeft}mm;">
        <div class="label-sheet-grid" style="grid-template-columns:repeat(${tpl.cols}, 1fr);grid-template-rows:repeat(${tpl.rows}, 1fr);column-gap:${tpl.gapX}mm;row-gap:${tpl.gapY}mm;">
          ${cellHtml}
        </div>
      </div>
    `;
  }).join('');
}

export function printLabels(items, opts, storeName) {
  const tpl = LABEL_TEMPLATES[opts.template] || LABEL_TEMPLATES.a4_3x10;
  const root = document.getElementById('print-root');
  root.innerHTML = buildLabelSheetsHtml(items, opts, storeName);
  setPrintPageRule(`@page { size: ${tpl.pageW}mm ${tpl.pageH}mm; margin: 0; }`);
  setTimeout(() => window.print(), 100);
}
