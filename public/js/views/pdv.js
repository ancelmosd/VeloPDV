import { api } from '../api.js';
import {
  brl, confirmDialog, esc, icon, METHOD_LABELS, num, openModal, promptDialog, toast
} from '../utils.js';
import { openReceiptModal } from '../print.js';
import { openCameraScanner } from '../scanner.js';

// Estado persistente do carrinho enquanto navega entre telas
const pdvState = {
  cart: [],
  customer: null,
  customerDoc: '',
  discount: 0,
  surcharge: 0,
  notes: '',
  selectedCat: '',
  search: ''
};

function calcTotals() {
  let subtotal = 0;
  for (const it of pdvState.cart) {
    const gross = Math.round(it.unit_price * it.quantity * 100) / 100;
    it.total = Math.max(0, Math.round((gross - (it.discount || 0)) * 100) / 100);
    subtotal += it.total;
  }
  subtotal = Math.round(subtotal * 100) / 100;
  const total = Math.max(0, Math.round((subtotal - pdvState.discount + pdvState.surcharge) * 100) / 100);
  const itemsCount = pdvState.cart.reduce((s, it) => s + Number(it.quantity), 0);
  return { subtotal, total, itemsCount };
}

export function resetPdvCart() {
  pdvState.cart = [];
  pdvState.customer = null;
  pdvState.customerDoc = '';
  pdvState.discount = 0;
  pdvState.surcharge = 0;
  pdvState.notes = '';
}

export async function renderPdv(container, ctx) {
  const [products, categories, customers, cashReg, suspended] = await Promise.all([
    api('/api/products'),
    api('/api/categories'),
    api('/api/customers'),
    api('/api/cash-register/current'),
    api('/api/suspended-sales')
  ]);
  ctx.setCashRegister(cashReg);

  let allProducts = products;
  let allCustomers = customers;
  let suspendedList = suspended;

  container.innerHTML = `
    <div class="pdv-layout">
      <!-- ESQUERDA: Busca + Categorias + Catálogo Visual -->
      <div class="pdv-left">
        <div class="pdv-search-bar">
          <div class="pdv-search-wrap">
            ${icon('barcode', 18)}
            <input type="text" id="pdv-search" class="pdv-search-input" placeholder="Bipe o código de barras, digite nome ou SKU e pressione Enter (F2)" value="${esc(pdvState.search)}" autocomplete="off" />
          </div>
          <button type="button" class="btn btn-primary btn-sm pdv-cam-btn" id="pdv-cam-btn" title="Ler código pela câmera do celular (Alt+C)">${icon('camera', 17)} <span class="hide-sm">Câmera</span></button>
          <div class="pdv-qty-badge" title="Multiplicador de quantidade ao bipar ou clicar">
            <span class="text-muted fw-700" style="font-size:12px">QTD</span>
            <input type="number" id="pdv-quick-qty" min="0.001" step="any" value="1" />
          </div>
          <button class="btn btn-outline btn-sm" id="pdv-misc-item" title="Adicionar item avulso sem cadastro">${icon('plus', 15)} Avulso</button>
        </div>

        <div class="pdv-cats" id="pdv-cats">
          <button class="cat-chip ${!pdvState.selectedCat ? 'active' : ''}" data-cat="">Todos (${allProducts.length})</button>
          ${categories.filter(c => c.active).map(c => `
            <button class="cat-chip ${String(pdvState.selectedCat) === String(c.id) ? 'active' : ''}" data-cat="${c.id}">
              <span class="cat-dot" style="background:${esc(c.color)}"></span>${esc(c.name)}
            </button>
          `).join('')}
        </div>

        <div class="pdv-grid" id="pdv-grid"></div>

        <div class="pdv-shortcuts">
          <span><span class="kbd">F2</span> Buscar/Bipar</span>
          <span><span class="kbd">F3</span> Cliente</span>
          <span><span class="kbd">F4</span> Desconto</span>
          <span><span class="kbd">F6</span> Suspender</span>
          <span><span class="kbd">F7</span> Recuperar (${suspendedList.length})</span>
          <span><span class="kbd">F8</span> Limpar</span>
          <span><span class="kbd">F9</span> Finalizar</span>
        </div>
      </div>

      <!-- DIREITA: Carrinho & Fechamento -->
      <div class="pdv-right">
        <div class="pdv-cart-head">
          <div style="display:flex;align-items:center;gap:8px">
            ${icon('cart', 18)}
            <strong>Carrinho</strong>
            <span class="badge badge-primary" id="cart-badge-count">0</span>
          </div>
          <div style="display:flex;gap:4px">
            <button class="btn btn-ghost btn-sm" id="pdv-btn-suspended" title="Vendas em espera (F7)">${icon('pause', 14)} <span id="susp-count">${suspendedList.length}</span></button>
            <button class="btn btn-ghost btn-sm text-danger" id="pdv-btn-clear" title="Limpar venda (F8)">${icon('trash', 14)}</button>
          </div>
        </div>

        <div class="pdv-customer-bar">
          <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
            ${icon('users', 14)} <span id="pdv-cust-label" class="fw-600">Consumidor Final</span>
          </div>
          <button class="btn btn-outline btn-sm" id="pdv-btn-customer">Cliente (F3)</button>
        </div>

        <div class="pdv-cart-list" id="pdv-cart-list"></div>

        <div class="pdv-summary">
          <div class="summary-line"><span>Subtotal</span><span id="sum-subtotal">R$ 0,00</span></div>
          <div class="summary-line" style="cursor:pointer" id="row-discount" title="Clique para alterar desconto">
            <span>Desconto (F4)</span><span class="text-danger" id="sum-discount">- R$ 0,00</span>
          </div>
          ${pdvState.surcharge > 0 ? `<div class="summary-line"><span>Acréscimo</span><span id="sum-surcharge">+ ${brl(pdvState.surcharge)}</span></div>` : '<div class="summary-line" id="row-surcharge" style="display:none"><span>Acréscimo</span><span id="sum-surcharge">+ R$ 0,00</span></div>'}
          <div class="summary-total">
            <span>TOTAL</span>
            <span class="amt" id="sum-total">R$ 0,00</span>
          </div>
          <div class="pdv-actions">
            <button class="btn btn-outline btn-sm" id="pdv-btn-discount">${icon('tag', 14)} Desconto (F4)</button>
            <button class="btn btn-outline btn-sm" id="pdv-btn-suspend">${icon('pause', 14)} Aguardar (F6)</button>
          </div>
          <button class="btn btn-success btn-lg btn-block" id="pdv-btn-checkout">
            ${icon('check', 20)} Finalizar Venda (F9)
          </button>
        </div>
      </div>
    </div>
  `;

  const searchInput = container.querySelector('#pdv-search');
  const qtyInput = container.querySelector('#pdv-quick-qty');
  const grid = container.querySelector('#pdv-grid');
  const cartList = container.querySelector('#pdv-cart-list');

  function updateCustomerLabel() {
    const lbl = container.querySelector('#pdv-cust-label');
    if (pdvState.customer) {
      lbl.textContent = pdvState.customer.name;
      lbl.style.color = 'var(--primary)';
    } else if (pdvState.customerDoc) {
      lbl.textContent = `CPF/CNPJ: ${pdvState.customerDoc}`;
      lbl.style.color = 'var(--text)';
    } else {
      lbl.textContent = 'Consumidor Final';
      lbl.style.color = 'var(--text-muted)';
    }
  }

  function renderGrid() {
    const q = pdvState.search.trim().toLowerCase();
    const filtered = allProducts.filter(p => {
      if (pdvState.selectedCat && String(p.category_id) !== String(pdvState.selectedCat)) return false;
      if (!q) return true;
      return (p.name || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q);
    });
    if (!filtered.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">${icon('search', 36)}<h4>Nenhum produto encontrado</h4><p>Tente outro nome ou código de barras</p></div>`;
      return;
    }
    grid.innerHTML = filtered.slice(0, 120).map(p => {
      const hasPromo = p.promo_price && p.promo_price > 0 && p.promo_price < p.sale_price;
      const price = hasPromo ? p.promo_price : p.sale_price;
      const stockClass = p.stock <= 0 ? 'badge-danger' : p.stock <= p.min_stock ? 'badge-warning' : 'badge-success';
      return `
        <button type="button" class="prod-tile ${p.stock <= 0 ? 'out-stock' : ''}" data-pid="${p.id}" style="--tile-color:${esc(p.category_color || p.color || '#2563eb')}">
          <div>
            <div class="prod-tile-name">${esc(p.name)}</div>
            <div class="prod-tile-meta mono">${esc(p.barcode || p.sku || '')}</div>
          </div>
          <div class="prod-tile-bottom">
            <div>
              ${hasPromo ? `<span class="prod-tile-promo">${brl(p.sale_price)}</span>` : ''}
              <span class="prod-tile-price">${brl(price)}</span>
            </div>
            <span class="prod-tile-stock ${stockClass}">${num(p.stock)} ${esc(p.unit)}</span>
          </div>
        </button>
      `;
    }).join('');
    grid.querySelectorAll('.prod-tile').forEach(btn => {
      btn.addEventListener('click', () => {
        const prod = allProducts.find(p => p.id === Number(btn.dataset.pid));
        if (prod) addProduct(prod);
      });
    });
  }

  function renderCart() {
    const { subtotal, total, itemsCount } = calcTotals();
    container.querySelector('#cart-badge-count').textContent = num(itemsCount);
    container.querySelector('#sum-subtotal').textContent = brl(subtotal);
    container.querySelector('#sum-discount').textContent = `- ${brl(pdvState.discount)}`;
    container.querySelector('#sum-total').textContent = brl(total);
    const surRow = container.querySelector('#row-surcharge');
    if (surRow) {
      surRow.style.display = pdvState.surcharge > 0 ? 'flex' : 'none';
      container.querySelector('#sum-surcharge').textContent = `+ ${brl(pdvState.surcharge)}`;
    }
    container.querySelector('#pdv-btn-checkout').disabled = pdvState.cart.length === 0;

    if (!pdvState.cart.length) {
      cartList.innerHTML = `<div class="empty-state" style="padding:48px 16px">${icon('barcode', 40)}<h4>Caixa livre</h4><p>Bipe um produto ou clique no catálogo ao lado</p></div>`;
      return;
    }

    cartList.innerHTML = pdvState.cart.map((it, idx) => `
      <div class="cart-item" data-idx="${idx}">
        <div class="cart-item-top">
          <div style="min-width:0">
            <div class="cart-item-name">${esc(it.name)}</div>
            <div class="text-muted" style="font-size:11.5px">${brl(it.unit_price)} / ${esc(it.unit)}${it.discount > 0 ? ` • <span class="text-danger">Desc. ${brl(it.discount)}</span>` : ''}</div>
          </div>
          <div style="display:flex;gap:2px;flex-shrink:0">
            <button class="btn btn-ghost btn-icon btn-sm" data-item-disc="${idx}" title="Desconto no item">${icon('tag', 13)}</button>
            <button class="btn btn-ghost btn-icon btn-sm text-danger" data-item-rm="${idx}" title="Remover item">${icon('x', 14)}</button>
          </div>
        </div>
        <div class="cart-item-bottom">
          <div class="qty-stepper">
            <button type="button" data-dec="${idx}">−</button>
            <input type="number" step="any" min="0.001" value="${it.quantity}" data-qty="${idx}" />
            <button type="button" data-inc="${idx}">+</button>
          </div>
          <div class="cart-item-total">${brl(it.total)}</div>
        </div>
      </div>
    `).join('');

    cartList.querySelectorAll('[data-dec]').forEach(b => b.onclick = () => {
      const it = pdvState.cart[Number(b.dataset.dec)];
      const step = ['KG', 'L', 'M'].includes(it.unit) ? 0.1 : 1;
      it.quantity = Math.max(0.001, Math.round((it.quantity - step) * 1000) / 1000);
      renderCart();
    });
    cartList.querySelectorAll('[data-inc]').forEach(b => b.onclick = () => {
      const it = pdvState.cart[Number(b.dataset.inc)];
      const step = ['KG', 'L', 'M'].includes(it.unit) ? 0.1 : 1;
      it.quantity = Math.round((it.quantity + step) * 1000) / 1000;
      renderCart();
    });
    cartList.querySelectorAll('[data-qty]').forEach(inp => inp.onchange = () => {
      const it = pdvState.cart[Number(inp.dataset.qty)];
      const val = Math.max(0.001, Number(String(inp.value).replace(',', '.')) || 1);
      it.quantity = Math.round(val * 1000) / 1000;
      renderCart();
    });
    cartList.querySelectorAll('[data-item-rm]').forEach(b => b.onclick = () => {
      pdvState.cart.splice(Number(b.dataset.itemRm), 1);
      renderCart();
    });
    cartList.querySelectorAll('[data-item-disc]').forEach(b => b.onclick = () => {
      const idx = Number(b.dataset.itemDisc);
      const it = pdvState.cart[idx];
      openDiscountModal(`Desconto — ${it.name}`, Math.round(it.unit_price * it.quantity * 100) / 100, it.discount || 0, (val) => {
        it.discount = val;
        renderCart();
      });
    });
  }

  function addProduct(prod, forcedQty = null) {
    const qty = Math.max(0.001, Number(forcedQty ?? String(qtyInput.value).replace(',', '.')) || 1);
    const hasPromo = prod.promo_price && prod.promo_price > 0 && prod.promo_price < prod.sale_price;
    const price = hasPromo ? Number(prod.promo_price) : Number(prod.sale_price);
    const existing = pdvState.cart.find(c => c.product_id === prod.id);
    if (existing) {
      existing.quantity = Math.round((existing.quantity + qty) * 1000) / 1000;
    } else {
      pdvState.cart.push({
        product_id: prod.id,
        name: prod.name,
        barcode: prod.barcode,
        unit: prod.unit,
        unit_price: price,
        quantity: qty,
        discount: 0,
        total: Math.round(price * qty * 100) / 100
      });
    }
    qtyInput.value = '1';
    renderCart();
    cartList.scrollTop = cartList.scrollHeight;
  }

  function openDiscountModal(title, baseAmount, currentDiscount, onApply) {
    openModal({
      title,
      size: 'sm',
      bodyHtml: `
        <div class="field">
          <label class="label">Valor base: <strong>${brl(baseAmount)}</strong></label>
          <div style="display:flex;gap:8px;margin-bottom:8px">
            <button type="button" class="btn btn-sm btn-primary" data-mode="val">Valor (R$)</button>
            <button type="button" class="btn btn-sm btn-outline" data-mode="pct">Percentual (%)</button>
          </div>
          <input type="number" step="0.01" min="0" id="disc-val" class="input input-lg tabular" value="${currentDiscount || 0}" />
          <div class="text-muted" style="font-size:12px;margin-top:4px" id="disc-preview"></div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline" data-zero>Zerar</button>
        <button type="button" class="btn btn-primary" data-apply>Aplicar Desconto</button>
      `,
      onMount: (el, close) => {
        let mode = 'val';
        const inp = el.querySelector('#disc-val');
        const prev = el.querySelector('#disc-preview');
        const update = () => {
          const v = Math.max(0, Number(inp.value) || 0);
          const amt = mode === 'pct' ? Math.round(baseAmount * (Math.min(100, v) / 100) * 100) / 100 : Math.min(baseAmount, v);
          prev.textContent = `Desconto: ${brl(amt)} → Novo valor: ${brl(Math.max(0, baseAmount - amt))}`;
          return amt;
        };
        el.querySelectorAll('[data-mode]').forEach(btn => btn.onclick = () => {
          mode = btn.dataset.mode;
          el.querySelectorAll('[data-mode]').forEach(b => {
            b.classList.toggle('btn-primary', b.dataset.mode === mode);
            b.classList.toggle('btn-outline', b.dataset.mode !== mode);
          });
          inp.value = mode === 'pct' ? '' : currentDiscount;
          inp.focus(); update();
        });
        inp.addEventListener('input', update);
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') { onApply(update()); close(); } });
        el.querySelector('[data-zero]').onclick = () => { onApply(0); close(); };
        el.querySelector('[data-apply]').onclick = () => { onApply(update()); close(); };
        setTimeout(() => { inp.focus(); inp.select(); update(); }, 30);
      }
    });
  }

  function openCustomerModal() {
    openModal({
      title: 'Selecionar Cliente / CPF na Nota',
      size: 'md',
      bodyHtml: `
        <div class="field">
          <label class="label">Buscar cliente cadastrado</label>
          <input type="text" id="cust-search" class="input" placeholder="Nome, CPF/CNPJ ou telefone..." />
        </div>
        <div style="max-height:240px;overflow-y:auto;border:1px solid var(--border);border-radius:8px;margin-bottom:14px" id="cust-list"></div>
        <div class="field" style="margin:0">
          <label class="label">CPF/CNPJ na nota (opcional)</label>
          <input type="text" id="cust-doc" class="input" placeholder="000.000.000-00" value="${esc(pdvState.customerDoc)}" />
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline" data-anon>Consumidor Final</button>
        <button type="button" class="btn btn-primary" data-save-doc>Confirmar</button>
      `,
      onMount: (el, close) => {
        const listEl = el.querySelector('#cust-list');
        const searchEl = el.querySelector('#cust-search');
        const docEl = el.querySelector('#cust-doc');
        const draw = () => {
          const q = searchEl.value.trim().toLowerCase();
          const filtered = allCustomers.filter(c => !q || c.name.toLowerCase().includes(q) || (c.cpf_cnpj || '').includes(q) || (c.phone || '').includes(q));
          listEl.innerHTML = filtered.length ? filtered.map(c => `
            <div style="padding:10px 12px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;cursor:pointer" data-cid="${c.id}">
              <div>
                <div class="fw-600">${esc(c.name)}</div>
                <div class="text-muted" style="font-size:12px">${esc(c.cpf_cnpj || 'Sem CPF')} • ${esc(c.phone || '')}</div>
              </div>
              <div class="text-right">
                ${c.balance_due > 0 ? `<div class="badge badge-warning">Deve ${brl(c.balance_due)}</div>` : ''}
                ${c.credit_limit > 0 ? `<div class="text-muted" style="font-size:11px">Limite: ${brl(c.credit_limit)}</div>` : ''}
              </div>
            </div>
          `).join('') : '<div class="empty-state" style="padding:20px">Nenhum cliente encontrado</div>';
          listEl.querySelectorAll('[data-cid]').forEach(row => row.onclick = () => {
            pdvState.customer = allCustomers.find(c => c.id === Number(row.dataset.cid));
            pdvState.customerDoc = pdvState.customer?.cpf_cnpj || '';
            updateCustomerLabel();
            close();
          });
        };
        searchEl.oninput = draw;
        draw();
        el.querySelector('[data-anon]').onclick = () => {
          pdvState.customer = null; pdvState.customerDoc = ''; updateCustomerLabel(); close();
        };
        el.querySelector('[data-save-doc]').onclick = () => {
          pdvState.customerDoc = docEl.value.trim(); updateCustomerLabel(); close();
        };
        setTimeout(() => searchEl.focus(), 30);
      }
    });
  }

  function openSuspendedModal() {
    openModal({
      title: 'Vendas em Espera',
      size: 'md',
      bodyHtml: suspendedList.length ? suspendedList.map(s => {
        let p = {};
        try { p = JSON.parse(s.payload_json); } catch {}
        const items = p.items || [];
        const sum = items.reduce((acc, it) => acc + (it.total || 0), 0) - (p.discount || 0);
        return `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:12px;border:1px solid var(--border);border-radius:10px;margin-bottom:8px;background:var(--surface-2)">
            <div>
              <div class="fw-700">${esc(s.label)}</div>
              <div class="text-muted" style="font-size:12px">${items.length} item(ns) • ${esc(s.customer_name || 'Consumidor Final')} • <strong>${brl(sum)}</strong></div>
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-primary btn-sm" data-rec="${s.id}">${icon('play', 14)} Recuperar</button>
              <button class="btn btn-ghost btn-sm text-danger" data-del="${s.id}">${icon('trash', 14)}</button>
            </div>
          </div>
        `;
      }).join('') : `<div class="empty-state">${icon('pause', 36)}<h4>Nenhuma venda suspensa</h4></div>`,
      onMount: (el, close) => {
        el.querySelectorAll('[data-rec]').forEach(b => b.onclick = async () => {
          const s = suspendedList.find(x => x.id === Number(b.dataset.rec));
          if (!s) return;
          const payload = JSON.parse(s.payload_json);
          pdvState.cart = payload.items || [];
          pdvState.discount = payload.discount || 0;
          pdvState.surcharge = payload.surcharge || 0;
          pdvState.customer = payload.customer || null;
          pdvState.customerDoc = payload.customerDoc || '';
          await api(`/api/suspended-sales/${s.id}`, { method: 'DELETE' });
          suspendedList = suspendedList.filter(x => x.id !== s.id);
          container.querySelector('#susp-count').textContent = suspendedList.length;
          updateCustomerLabel();
          renderCart();
          close();
          toast('Venda recuperada!', 'success');
        });
        el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
          const id = Number(b.dataset.del);
          await api(`/api/suspended-sales/${id}`, { method: 'DELETE' });
          suspendedList = suspendedList.filter(x => x.id !== id);
          container.querySelector('#susp-count').textContent = suspendedList.length;
          close();
          openSuspendedModal();
        });
      }
    });
  }

  function openCheckoutModal() {
    if (!pdvState.cart.length) return;
    if (ctx.settings.require_open_cash === '1' && !ctx.cashRegister) {
      toast('Abra o caixa antes de finalizar vendas!', 'warning');
      ctx.openCashModal();
      return;
    }
    const { total } = calcTotals();
    let activeMethod = 'dinheiro';
    let payments = []; // split payments list
    let installments = 1;

    openModal({
      title: `Finalizar Venda — ${brl(total)}`,
      size: 'lg',
      closeOnBackdrop: false,
      bodyHtml: `
        <div class="pay-total-banner">
          <div><div class="lbl">Total da Venda</div><div class="val">${brl(total)}</div></div>
          <div><div class="lbl">Pago</div><div class="val text-success" id="chk-paid">R$ 0,00</div></div>
          <div><div class="lbl" id="chk-rem-lbl">Restante</div><div class="val text-danger" id="chk-rem">${brl(total)}</div></div>
        </div>

        <div class="pay-methods-grid">
          <button type="button" class="pay-method-btn active" data-m="dinheiro">${icon('money')} Dinheiro</button>
          <button type="button" class="pay-method-btn" data-m="pix">${icon('qr')} PIX</button>
          <button type="button" class="pay-method-btn" data-m="debito">${icon('card')} Débito</button>
          <button type="button" class="pay-method-btn" data-m="credito">${icon('card')} Crédito</button>
          <button type="button" class="pay-method-btn" data-m="crediario">${icon('users')} Crediário</button>
        </div>

        <div class="field-row" style="align-items:end">
          <div class="field" style="margin:0">
            <label class="label" id="chk-input-lbl">Valor recebido em Dinheiro (R$)</label>
            <input type="number" step="0.01" min="0" id="chk-amount" class="input input-lg tabular" value="${total.toFixed(2)}" />
          </div>
          <div style="display:flex;gap:8px;align-items:end">
            <div class="field" id="chk-inst-wrap" style="display:none;margin:0;width:110px">
              <label class="label">Parcelas</label>
              <select id="chk-installments" class="select" style="padding:12px 10px">
                ${[1,2,3,4,5,6,7,8,9,10,11,12].map(n => `<option value="${n}">${n}x</option>`).join('')}
              </select>
            </div>
            <button type="button" class="btn btn-outline btn-lg" id="chk-add-split">${icon('plus', 16)} Adicionar</button>
          </div>
        </div>

        <div id="chk-quick-cash" class="quick-cash">
          <button type="button" class="btn btn-sm btn-outline" data-qc="exact">Exato</button>
          ${[10, 20, 50, 100, 200].map(v => `<button type="button" class="btn btn-sm btn-outline" data-qc="${v}">R$ ${v}</button>`).join('')}
        </div>

        <div id="chk-pix-box" style="display:none;margin-top:12px;padding:12px;border-radius:10px;background:var(--info-soft);color:var(--text);font-size:13px">
          <strong>Chave PIX da Loja:</strong> <span class="mono fw-700">${esc(ctx.settings.pix_key || 'Configure em Configurações')}</span>
          ${ctx.settings.pix_name ? `<div style="font-size:12px;color:var(--text-muted)">Favorecido: ${esc(ctx.settings.pix_name)}</div>` : ''}
        </div>

        <div id="chk-credit-box" style="display:none;margin-top:12px;padding:12px;border-radius:10px;background:var(--warning-soft);font-size:13px">
          ${pdvState.customer
            ? `Cliente: <strong>${esc(pdvState.customer.name)}</strong> • Deve: ${brl(pdvState.customer.balance_due)} • Limite: ${pdvState.customer.credit_limit > 0 ? brl(pdvState.customer.credit_limit) : 'Ilimitado'}`
            : `<strong>Atenção:</strong> Selecione um cliente cadastrado antes de usar Crediário/Fiado.`
          }
        </div>

        <div id="chk-splits-wrap" style="margin-top:14px"></div>

        <div class="field-row" style="margin-top:14px">
          <div class="field" style="margin:0">
            <label class="label">Acréscimo / Taxa (R$)</label>
            <input type="number" step="0.01" min="0" id="chk-surcharge" class="input tabular" value="${pdvState.surcharge || 0}" />
          </div>
          <div class="field" style="margin:0">
            <label class="label">Observações da venda</label>
            <input type="text" id="chk-notes" class="input" value="${esc(pdvState.notes)}" placeholder="Opcional" />
          </div>
        </div>
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline" data-modal-close>Cancelar (Esc)</button>
        <button type="button" class="btn btn-success btn-lg" id="chk-confirm">${icon('check', 18)} Confirmar Venda</button>
      `,
      onMount: (el, close) => {
        const amtInput = el.querySelector('#chk-amount');
        const paidEl = el.querySelector('#chk-paid');
        const remEl = el.querySelector('#chk-rem');
        const remLbl = el.querySelector('#chk-rem-lbl');
        const splitsWrap = el.querySelector('#chk-splits-wrap');
        const instWrap = el.querySelector('#chk-inst-wrap');
        const instSel = el.querySelector('#chk-installments');
        const quickCash = el.querySelector('#chk-quick-cash');
        const pixBox = el.querySelector('#chk-pix-box');
        const credBox = el.querySelector('#chk-credit-box');
        const inputLbl = el.querySelector('#chk-input-lbl');
        const surInput = el.querySelector('#chk-surcharge');

        const currentTotal = () => Math.max(0, Math.round((calcTotals().subtotal - pdvState.discount + (Number(surInput.value) || 0)) * 100) / 100);

        const refreshSummary = () => {
          const t = currentTotal();
          const paidSplit = payments.reduce((s, p) => s + p.amount, 0);
          const pendingAmt = Number(amtInput.value) || 0;
          const totalWithLive = payments.length === 0 ? pendingAmt : paidSplit;
          const diff = Math.round((totalWithLive - t) * 100) / 100;
          paidEl.textContent = brl(paidSplit);
          if (diff >= 0 && payments.length > 0) {
            remLbl.textContent = 'Troco';
            remEl.textContent = brl(payments.reduce((s, p) => s + Math.max(0, (p.received || p.amount) - p.amount), 0));
            remEl.className = 'val text-success';
          } else {
            const rem = Math.max(0, Math.round((t - paidSplit) * 100) / 100);
            if (payments.length === 0 && activeMethod === 'dinheiro' && pendingAmt > t) {
              remLbl.textContent = 'Troco';
              remEl.textContent = brl(pendingAmt - t);
              remEl.className = 'val text-success';
            } else {
              remLbl.textContent = 'Restante';
              remEl.textContent = brl(rem);
              remEl.className = rem > 0.01 ? 'val text-danger' : 'val text-success';
            }
          }

          splitsWrap.innerHTML = payments.length ? `
            <div style="font-size:12px;font-weight:700;color:var(--text-muted);margin-bottom:6px;text-transform:uppercase">Pagamentos Adicionados</div>
            ${payments.map((p, i) => `
              <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border:1px solid var(--border);border-radius:8px;margin-bottom:5px;background:var(--surface-2)">
                <span><strong>${METHOD_LABELS[p.method]}</strong>${p.method === 'credito' && p.installments > 1 ? ` (${p.installments}x)` : ''}${p.received && p.received > p.amount ? ` • Recebido ${brl(p.received)} (Troco ${brl(p.received - p.amount)})` : ''}</span>
                <div style="display:flex;align-items:center;gap:10px">
                  <strong class="tabular">${brl(p.amount)}</strong>
                  <button type="button" class="btn btn-ghost btn-sm text-danger" data-rm-pay="${i}">${icon('x', 14)}</button>
                </div>
              </div>
            `).join('')}
          ` : '';
          splitsWrap.querySelectorAll('[data-rm-pay]').forEach(b => b.onclick = () => {
            payments.splice(Number(b.dataset.rmPay), 1);
            const rem = Math.max(0, Math.round((currentTotal() - payments.reduce((s, p) => s + p.amount, 0)) * 100) / 100);
            amtInput.value = rem.toFixed(2);
            refreshSummary();
          });
        };

        const setMethod = (m) => {
          activeMethod = m;
          el.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('active', b.dataset.m === m));
          instWrap.style.display = m === 'credito' ? 'flex' : 'none';
          quickCash.style.display = m === 'dinheiro' ? 'flex' : 'none';
          pixBox.style.display = m === 'pix' ? 'block' : 'none';
          credBox.style.display = m === 'crediario' ? 'block' : 'none';
          inputLbl.textContent = m === 'dinheiro' ? 'Valor recebido em Dinheiro (R$)' : `Valor em ${METHOD_LABELS[m]} (R$)`;
          amtInput.focus();
          amtInput.select();
          refreshSummary();
        };

        el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => setMethod(b.dataset.m));
        el.querySelectorAll('[data-qc]').forEach(b => b.onclick = () => {
          const rem = Math.max(0, Math.round((currentTotal() - payments.reduce((s, p) => s + p.amount, 0)) * 100) / 100);
          amtInput.value = (b.dataset.qc === 'exact' ? rem : Number(b.dataset.qc)).toFixed(2);
          refreshSummary();
        });
        amtInput.oninput = refreshSummary;
        surInput.oninput = () => {
          pdvState.surcharge = Math.max(0, Number(surInput.value) || 0);
          refreshSummary();
        };
        instSel.onchange = () => { installments = Number(instSel.value) || 1; };

        const addPaymentLine = () => {
          const t = currentTotal();
          const paidSoFar = payments.reduce((s, p) => s + p.amount, 0);
          const rem = Math.max(0, Math.round((t - paidSoFar) * 100) / 100);
          const typed = Math.round((Number(amtInput.value) || 0) * 100) / 100;
          if (typed <= 0 || rem <= 0) return;
          if (activeMethod === 'crediario' && !pdvState.customer) {
            toast('Selecione um cliente para Crediário/Fiado.', 'warning');
            return;
          }
          const applied = Math.min(typed, rem);
          payments.push({
            method: activeMethod,
            amount: applied,
            installments: activeMethod === 'credito' ? installments : 1,
            received: activeMethod === 'dinheiro' ? typed : null
          });
          const nextRem = Math.max(0, Math.round((t - payments.reduce((s, p) => s + p.amount, 0)) * 100) / 100);
          amtInput.value = nextRem.toFixed(2);
          refreshSummary();
        };

        el.querySelector('#chk-add-split').onclick = addPaymentLine;

        const confirmBtn = el.querySelector('#chk-confirm');
        const submitSale = async () => {
          const t = currentTotal();
          const paidSoFar = payments.reduce((s, p) => s + p.amount, 0);
          if (Math.abs(paidSoFar - t) > 0.05) {
            // Auto-adiciona o método ativo se fechar a conta
            addPaymentLine();
          }
          const finalPaid = payments.reduce((s, p) => s + p.amount, 0);
          if (Math.abs(finalPaid - t) > 0.05) {
            toast(`Faltam ${brl(t - finalPaid)} para fechar o pagamento.`, 'warning');
            return;
          }
          confirmBtn.disabled = true;
          confirmBtn.textContent = 'Finalizando...';
          try {
            const sale = await api('/api/sales', {
              method: 'POST',
              body: {
                items: pdvState.cart.map(it => ({
                  product_id: it.product_id,
                  name: it.name,
                  unit: it.unit,
                  quantity: it.quantity,
                  unit_price: it.unit_price,
                  discount: it.discount || 0
                })),
                payments,
                customer_id: pdvState.customer ? pdvState.customer.id : null,
                customer_doc: pdvState.customerDoc,
                discount: pdvState.discount,
                surcharge: pdvState.surcharge,
                notes: el.querySelector('#chk-notes').value.trim()
              }
            });
            resetPdvCart();
            // Atualiza lista de produtos e caixa
            const [freshProds, freshCash] = await Promise.all([api('/api/products'), api('/api/cash-register/current')]);
            allProducts = freshProds;
            ctx.setCashRegister(freshCash);
            close();
            updateCustomerLabel();
            renderGrid();
            renderCart();
            toast(`Venda ${sale.code} concluída!`, 'success');
            openReceiptModal(sale, ctx.settings);
          } catch (err) {
            toast(err.message, 'error');
            confirmBtn.disabled = false;
            confirmBtn.innerHTML = `${icon('check', 18)} Confirmar Venda`;
          }
        };

        confirmBtn.onclick = submitSale;
        refreshSummary();
        setTimeout(() => { amtInput.focus(); amtInput.select(); }, 40);
      }
    });
  }

  // Eventos principais
  searchInput.addEventListener('input', () => {
    pdvState.search = searchInput.value;
    renderGrid();
  });

  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const raw = searchInput.value.trim();
      if (!raw) return;
      // Match exato de código de barras ou SKU primeiro
      const exact = allProducts.find(p => (p.barcode && p.barcode === raw) || (p.sku && p.sku.toLowerCase() === raw.toLowerCase()));
      if (exact) {
        addProduct(exact);
        searchInput.value = ''; pdvState.search = ''; renderGrid();
        toast(`Adicionado: ${exact.name}`, 'success', 1500);
        return;
      }
      // Se só restou 1 resultado na busca, adiciona ele
      const matches = allProducts.filter(p =>
        (!pdvState.selectedCat || String(p.category_id) === String(pdvState.selectedCat)) &&
        ((p.name || '').toLowerCase().includes(raw.toLowerCase()) || (p.barcode || '').includes(raw))
      );
      if (matches.length === 1) {
        addProduct(matches[0]);
        searchInput.value = ''; pdvState.search = ''; renderGrid();
      } else if (!matches.length) {
        toast('Produto não encontrado!', 'warning', 2000);
        searchInput.select();
      }
    }
  });

  container.querySelectorAll('.cat-chip').forEach(ch => {
    ch.onclick = () => {
      pdvState.selectedCat = ch.dataset.cat;
      container.querySelectorAll('.cat-chip').forEach(c => c.classList.toggle('active', c === ch));
      renderGrid();
    };
  });

  container.querySelector('#pdv-cam-btn').onclick = () => {
    openCameraScanner({
      title: 'Ler Produto pela Câmera',
      continuous: true,
      onScan: (code) => {
        const clean = code.trim();
        const found = allProducts.find(p =>
          (p.barcode && p.barcode === clean) ||
          (p.sku && p.sku.toLowerCase() === clean.toLowerCase())
        );
        if (found) {
          addProduct(found);
          toast(`Adicionado: ${found.name}`, 'success', 1500);
          return `${found.name} (${brl(found.promo_price || found.sale_price)})`;
        }
        toast(`Produto não encontrado: ${clean}`, 'warning', 2200);
        return 'Não cadastrado';
      }
    });
  };

  container.querySelector('#pdv-misc-item').onclick = () => {
    openModal({
      title: 'Adicionar Item Avulso',
      size: 'sm',
      bodyHtml: `
        <div class="field"><label class="label">Descrição</label><input id="misc-name" class="input" placeholder="Ex: Serviço de embalagem" /></div>
        <div class="field-row">
          <div class="field"><label class="label">Preço Unit. (R$)</label><input id="misc-price" type="number" step="0.01" class="input tabular" /></div>
          <div class="field"><label class="label">Qtd.</label><input id="misc-qty" type="number" step="any" value="1" class="input tabular" /></div>
        </div>
      `,
      footerHtml: `<button class="btn btn-outline" data-modal-close>Cancelar</button><button class="btn btn-primary" data-add>Adicionar</button>`,
      onMount: (el, close) => {
        el.querySelector('[data-add]').onclick = () => {
          const name = el.querySelector('#misc-name').value.trim() || 'Item avulso';
          const price = Number(el.querySelector('#misc-price').value) || 0;
          const qty = Math.max(0.001, Number(el.querySelector('#misc-qty').value) || 1);
          if (price <= 0) return toast('Informe um preço válido.', 'warning');
          pdvState.cart.push({ product_id: null, name, barcode: '', unit: 'UN', unit_price: price, quantity: qty, discount: 0, total: Math.round(price * qty * 100) / 100 });
          renderCart(); close();
        };
      }
    });
  };

  const openDiscAction = () => {
    const { subtotal } = calcTotals();
    if (subtotal <= 0) return;
    openDiscountModal('Desconto Geral na Venda', subtotal, pdvState.discount, (val) => {
      pdvState.discount = val; renderCart();
    });
  };
  container.querySelector('#pdv-btn-discount').onclick = openDiscAction;
  container.querySelector('#row-discount').onclick = openDiscAction;
  container.querySelector('#pdv-btn-customer').onclick = openCustomerModal;
  container.querySelector('#pdv-btn-suspended').onclick = openSuspendedModal;
  container.querySelector('#pdv-btn-checkout').onclick = openCheckoutModal;

  const suspendAction = async () => {
    if (!pdvState.cart.length) return;
    const label = await promptDialog({ title: 'Suspender Venda', label: 'Identificação para lembrar', placeholder: 'Ex: Cliente camisa azul / Mesa 3', defaultValue: pdvState.customer ? pdvState.customer.name : '', confirmText: 'Suspender' });
    if (!label) return;
    const created = await api('/api/suspended-sales', {
      method: 'POST',
      body: {
        label,
        customer_id: pdvState.customer ? pdvState.customer.id : null,
        payload: { items: pdvState.cart, discount: pdvState.discount, surcharge: pdvState.surcharge, customer: pdvState.customer, customerDoc: pdvState.customerDoc }
      }
    });
    suspendedList.unshift(created);
    container.querySelector('#susp-count').textContent = suspendedList.length;
    resetPdvCart();
    updateCustomerLabel();
    renderCart();
    toast('Venda colocada em espera!', 'info');
  };
  container.querySelector('#pdv-btn-suspend').onclick = suspendAction;

  const clearAction = async () => {
    if (!pdvState.cart.length) return;
    const ok = await confirmDialog({ title: 'Limpar carrinho?', message: 'Todos os itens adicionados na venda atual serão removidos.', confirmText: 'Limpar', danger: true });
    if (!ok) return;
    resetPdvCart();
    updateCustomerLabel();
    renderCart();
  };
  container.querySelector('#pdv-btn-clear').onclick = clearAction;

  // Atalhos de teclado dedicados ao PDV
  const onKeyDown = (e) => {
    if (document.querySelector('.modal-backdrop')) return;
    if (e.key === 'F2') { e.preventDefault(); searchInput.focus(); searchInput.select(); }
    if (e.key === 'F3') { e.preventDefault(); openCustomerModal(); }
    if (e.key === 'F4') { e.preventDefault(); openDiscAction(); }
    if (e.key === 'F6') { e.preventDefault(); suspendAction(); }
    if (e.key === 'F7') { e.preventDefault(); openSuspendedModal(); }
    if (e.key === 'F8') { e.preventDefault(); clearAction(); }
    if (e.key === 'F9' || e.key === 'F10') { e.preventDefault(); openCheckoutModal(); }
  };
  window.addEventListener('keydown', onKeyDown);

  updateCustomerLabel();
  renderGrid();
  renderCart();
  setTimeout(() => searchInput.focus(), 50);

  return () => {
    window.removeEventListener('keydown', onKeyDown);
  };
}
