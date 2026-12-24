'use strict';

const http = require('node:http');
const https = require('node:https');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {
  db,
  DB_PATH,
  hashPassword,
  verifyPassword,
  calcEan13CheckDigit,
  generateEan13,
  runTx,
  getSetting,
  setSetting,
  getAllSettings
} = require('./db');

const PORT = Number(process.env.PORT || 3000);
const HTTPS_PORT = Number(process.env.HTTPS_PORT || 3443);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const CERTS_DIR = path.join(__dirname, 'certs');
const CERT_KEY_PATH = path.join(CERTS_DIR, 'key.pem');
const CERT_FILE_PATH = path.join(CERTS_DIR, 'cert.pem');

function getLanIpv4s() {
  const ips = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const iface of list || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  // Prioriza redes Wi-Fi/LAN domésticas comuns (192.168.*, 10.*)
  return ips.sort((a, b) => {
    const score = ip => ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2;
    return score(a) - score(b);
  });
}

function hasHttpsCert() {
  return fs.existsSync(CERT_KEY_PATH) && fs.existsSync(CERT_FILE_PATH);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round3(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000;
}

function nowLocalSql() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

function todayIso() {
  return nowLocalSql().slice(0, 10);
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function parseBody(req, maxBytes = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        reject(new HttpError(413, 'Arquivo ou requisição muito grande.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new HttpError(400, 'JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

function getOverdueSummary() {
  const today = todayIso();
  const row = db.prepare(`
    SELECT
      COUNT(*) AS count,
      COUNT(DISTINCT customer_id) AS customers_count,
      COALESCE(SUM(amount - paid_amount), 0) AS total
    FROM customer_installments
    WHERE status IN ('pendente', 'parcial') AND due_date < ?
  `).get(today);
  const dueTodayRow = db.prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(amount - paid_amount), 0) AS total
    FROM customer_installments
    WHERE status IN ('pendente', 'parcial') AND due_date = ?
  `).get(today);
  return {
    count: row.count || 0,
    customers_count: row.customers_count || 0,
    total: round2(row.total || 0),
    due_today_count: dueTodayRow.count || 0,
    due_today_total: round2(dueTodayRow.total || 0)
  };
}

function getAuthUser(req) {
  const auth = req.headers.authorization || '';
  let token = '';
  if (auth.startsWith('Bearer ')) {
    token = auth.slice(7).trim();
  }
  if (!token) return null;
  const row = db.prepare(`
    SELECT s.token, s.expires_at, u.id, u.name, u.username, u.role, u.active
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ?
  `).get(token);
  if (!row || !row.active) return null;
  if (row.expires_at < nowLocalSql()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return { id: row.id, name: row.name, username: row.username, role: row.role, token: row.token };
}

function requireAuth(req) {
  const user = getAuthUser(req);
  if (!user) throw new HttpError(401, 'Sessão expirada ou não autenticada.');
  return user;
}

function requireAdmin(req) {
  const user = requireAuth(req);
  if (user.role !== 'admin') throw new HttpError(403, 'Acesso restrito a administradores.');
  return user;
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const expiresAt = `${exp.getFullYear()}-${String(exp.getMonth() + 1).padStart(2, '0')}-${String(exp.getDate()).padStart(2, '0')} ${String(exp.getHours()).padStart(2, '0')}:${String(exp.getMinutes()).padStart(2, '0')}:${String(exp.getSeconds()).padStart(2, '0')}`;
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expiresAt);
  return token;
}

function nextBarcode() {
  const current = Number(getSetting('barcode_counter', '100025')) || 100025;
  let candidate = current;
  while (true) {
    const code = generateEan13(candidate);
    const exists = db.prepare('SELECT id FROM products WHERE barcode = ?').get(code);
    candidate++;
    if (!exists) {
      setSetting('barcode_counter', String(candidate));
      return code;
    }
  }
}

function nextSaleCode() {
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM sales').get();
  return `VD-${String((row.m || 0) + 1).padStart(5, '0')}`;
}

function nextBatchCode(type) {
  const prefix = type === 'entrada' ? 'ENT' : type === 'saida' ? 'SAI' : 'AJU';
  const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM stock_batches').get();
  return `${prefix}-${String((row.m || 0) + 1).padStart(4, '0')}`;
}

function getOpenCashRegister() {
  return db.prepare(`
    SELECT cr.*, u.name AS user_name
    FROM cash_registers cr
    JOIN users u ON u.id = cr.user_id
    WHERE cr.status = 'aberto'
    ORDER BY cr.id DESC LIMIT 1
  `).get() || null;
}

function computeCashRegisterSummary(registerId) {
  const reg = db.prepare(`
    SELECT cr.*, u.name AS user_name
    FROM cash_registers cr
    JOIN users u ON u.id = cr.user_id
    WHERE cr.id = ?
  `).get(registerId);
  if (!reg) return null;

  const payments = db.prepare(`
    SELECT sp.method, COALESCE(SUM(sp.amount), 0) AS total, COUNT(DISTINCT sp.sale_id) AS qty
    FROM sale_payments sp
    JOIN sales s ON s.id = sp.sale_id
    WHERE s.cash_register_id = ? AND s.status = 'concluida'
    GROUP BY sp.method
  `).all(registerId);

  const byMethod = { dinheiro: 0, pix: 0, debito: 0, credito: 0, crediario: 0 };
  for (const p of payments) {
    byMethod[p.method] = round2(p.total);
  }

  const salesAgg = db.prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS total, COALESCE(SUM(discount), 0) AS discount
    FROM sales WHERE cash_register_id = ? AND status = 'concluida'
  `).get(registerId);

  const cancelledAgg = db.prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS total
    FROM sales WHERE cash_register_id = ? AND status = 'cancelada'
  `).get(registerId);

  const finAgg = db.prepare(`
    SELECT type, COALESCE(SUM(amount), 0) AS total
    FROM financial_entries
    WHERE cash_register_id = ? AND status = 'pago' AND sale_id IS NULL
    GROUP BY type
  `).all(registerId);

  let suprimentos = 0;
  let sangrias = 0;
  let extraCashIn = 0;
  let extraCashOut = 0;
  for (const f of finAgg) {
    if (f.type === 'suprimento') suprimentos = round2(f.total);
    if (f.type === 'sangria') sangrias = round2(f.total);
  }

  const cashMovs = db.prepare(`
    SELECT type, COALESCE(SUM(amount), 0) AS total
    FROM financial_entries
    WHERE cash_register_id = ? AND status = 'pago' AND sale_id IS NULL AND payment_method = 'dinheiro'
    GROUP BY type
  `).all(registerId);
  for (const f of cashMovs) {
    if (f.type === 'entrada') extraCashIn = round2(f.total);
    if (f.type === 'saida') extraCashOut = round2(f.total);
  }

  const expectedCash = round2(reg.opening_amount + byMethod.dinheiro + suprimentos + extraCashIn - sangrias - extraCashOut);

  return {
    ...reg,
    by_method: byMethod,
    sales_count: salesAgg.count,
    sales_total: round2(salesAgg.total),
    sales_discount: round2(salesAgg.discount),
    cancelled_count: cancelledAgg.count,
    cancelled_total: round2(cancelledAgg.total),
    suprimentos,
    sangrias,
    extra_cash_in: extraCashIn,
    extra_cash_out: extraCashOut,
    expected_cash_live: expectedCash
  };
}

function getDateRange(searchParams, defaultDays = 30) {
  let start = searchParams.get('start') || '';
  let end = searchParams.get('end') || '';
  if (!start) {
    const d = new Date();
    d.setDate(d.getDate() - (defaultDays - 1));
    start = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  if (!end) end = todayIso();
  return { start, end, startTs: `${start} 00:00:00`, endTs: `${end} 23:59:59` };
}

function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const fullPath = path.normalize(path.join(PUBLIC_DIR, safePath));
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
    });
    fs.createReadStream(fullPath).pipe(res);
    return;
  }
  // SPA fallback
  const indexHtml = path.join(PUBLIC_DIR, 'index.html');
  if (!pathname.startsWith('/api/') && fs.existsSync(indexHtml)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    fs.createReadStream(indexHtml).pipe(res);
    return;
  }
  sendJson(res, 404, { error: 'Recurso não encontrado.' });
}

async function handleApi(req, res, url) {
  const method = req.method;
  const pathname = url.pathname;
  const params = url.searchParams;

  // --- AUTH (público) ---
  if (method === 'POST' && pathname === '/api/auth/login') {
    const body = await parseBody(req);
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    const pin = String(body.pin || '').trim();

    let user = null;
    if (pin && !password && !username) {
      user = db.prepare('SELECT * FROM users WHERE pin = ? AND active = 1').get(pin);
    } else {
      user = db.prepare('SELECT * FROM users WHERE username = ? AND active = 1').get(username);
      if (user && !verifyPassword(password, user.password_hash)) {
        user = null;
      }
    }
    if (!user) throw new HttpError(401, 'Usuário ou senha inválidos.');
    const token = createSession(user.id);
    return sendJson(res, 200, {
      token,
      user: { id: user.id, name: user.name, username: user.username, role: user.role }
    });
  }

  if (method === 'GET' && pathname === '/api/auth/public-info') {
    return sendJson(res, 200, {
      store_name: getSetting('store_name', 'VeloPDV'),
      theme: getSetting('theme', 'light')
    });
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    const user = getAuthUser(req);
    if (user) db.prepare('DELETE FROM sessions WHERE token = ?').run(user.token);
    return sendJson(res, 200, { ok: true });
  }

  // Todas as rotas abaixo exigem autenticação
  const user = requireAuth(req);

  if (method === 'GET' && pathname === '/api/auth/me') {
    const settings = getAllSettings();
    const openReg = getOpenCashRegister();
    return sendJson(res, 200, {
      user: { id: user.id, name: user.name, username: user.username, role: user.role },
      settings,
      cash_register: openReg ? computeCashRegisterSummary(openReg.id) : null,
      overdue_crediario: getOverdueSummary()
    });
  }

  // --- CREDIÁRIO / NOTIFICAÇÕES DE ATRASO ---
  if (method === 'GET' && pathname === '/api/crediario/overdue') {
    const today = todayIso();
    const rows = db.prepare(`
      SELECT ci.*, s.code AS sale_code, c.name AS customer_name, c.phone AS customer_phone, c.cpf_cnpj AS customer_cpf,
             CAST(julianday(?) - julianday(ci.due_date) AS INTEGER) AS days_overdue
      FROM customer_installments ci
      JOIN sales s ON s.id = ci.sale_id
      JOIN customers c ON c.id = ci.customer_id
      WHERE ci.status IN ('pendente', 'parcial') AND ci.due_date <= ?
      ORDER BY ci.due_date ASC, ci.id ASC
      LIMIT 200
    `).all(today, today);
    const items = rows.map(r => ({
      ...r,
      remaining: round2(r.amount - r.paid_amount),
      is_overdue: r.due_date < today,
      days_overdue: Math.max(0, Number(r.days_overdue || 0))
    }));
    return sendJson(res, 200, {
      summary: getOverdueSummary(),
      items
    });
  }

  // --- DASHBOARD ---
  if (method === 'GET' && pathname === '/api/dashboard') {
    const today = todayIso();
    const todayStart = `${today} 00:00:00`;
    const todayEnd = `${today} 23:59:59`;

    const todayStats = db.prepare(`
      SELECT
        COUNT(*) AS sales_count,
        COALESCE(SUM(total), 0) AS revenue,
        COALESCE(SUM(total - total_cost), 0) AS profit,
        COALESCE(SUM(discount), 0) AS discounts
      FROM sales
      WHERE status = 'concluida' AND created_at BETWEEN ? AND ?
    `).get(todayStart, todayEnd);

    const lowStock = db.prepare(`
      SELECT p.id, p.name, p.sku, p.barcode, p.unit, p.stock, p.min_stock, p.sale_price, c.name AS category_name
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE p.active = 1 AND p.stock <= p.min_stock
      ORDER BY p.stock ASC, p.name ASC
      LIMIT 15
    `).all();

    const lowStockCount = db.prepare(`
      SELECT COUNT(*) AS c FROM products WHERE active = 1 AND stock <= min_stock
    `).get().c;

    const outOfStockCount = db.prepare(`
      SELECT COUNT(*) AS c FROM products WHERE active = 1 AND stock <= 0
    `).get().c;

    const totalProducts = db.prepare('SELECT COUNT(*) AS c FROM products WHERE active = 1').get().c;

    const pendingPayables = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
      FROM financial_entries WHERE type = 'saida' AND status = 'pendente'
    `).get();

    // Últimos 7 dias
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
      const row = db.prepare(`
        SELECT COALESCE(SUM(total), 0) AS revenue, COUNT(*) AS count, COALESCE(SUM(total - total_cost), 0) AS profit
        FROM sales WHERE status = 'concluida' AND created_at BETWEEN ? AND ?
      `).get(`${iso} 00:00:00`, `${iso} 23:59:59`);
      days.push({ date: iso, label, revenue: round2(row.revenue), count: row.count, profit: round2(row.profit) });
    }

    const weekStart = days[0].date + ' 00:00:00';
    const paymentMix = db.prepare(`
      SELECT sp.method, COALESCE(SUM(sp.amount), 0) AS total, COUNT(*) AS count
      FROM sale_payments sp
      JOIN sales s ON s.id = sp.sale_id
      WHERE s.status = 'concluida' AND s.created_at BETWEEN ? AND ?
      GROUP BY sp.method
      ORDER BY total DESC
    `).all(weekStart, todayEnd);

    const topProducts = db.prepare(`
      SELECT si.product_id, si.product_name, si.unit,
             SUM(si.quantity) AS qty, SUM(si.total) AS revenue
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      WHERE s.status = 'concluida' AND s.created_at BETWEEN ? AND ?
      GROUP BY si.product_id, si.product_name, si.unit
      ORDER BY revenue DESC
      LIMIT 6
    `).all(weekStart, todayEnd);

    const recentSales = db.prepare(`
      SELECT s.id, s.code, s.total, s.status, s.created_at, u.name AS user_name, c.name AS customer_name,
             (SELECT GROUP_CONCAT(method, ', ') FROM sale_payments WHERE sale_id = s.id) AS methods
      FROM sales s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN customers c ON c.id = s.customer_id
      ORDER BY s.id DESC LIMIT 8
    `).all();

    const openReg = getOpenCashRegister();
    const cashSummary = openReg ? computeCashRegisterSummary(openReg.id) : null;

    const receivables = db.prepare('SELECT COALESCE(SUM(balance_due), 0) AS total FROM customers WHERE balance_due > 0').get().total;
    const overdueCrediario = getOverdueSummary();

    return sendJson(res, 200, {
      today: {
        sales_count: todayStats.sales_count,
        revenue: round2(todayStats.revenue),
        profit: round2(todayStats.profit),
        ticket_avg: todayStats.sales_count > 0 ? round2(todayStats.revenue / todayStats.sales_count) : 0,
        discounts: round2(todayStats.discounts)
      },
      inventory: {
        total_products: totalProducts,
        low_stock_count: lowStockCount,
        out_of_stock_count: outOfStockCount
      },
      finance: {
        pending_payables_total: round2(pendingPayables.total),
        pending_payables_count: pendingPayables.count,
        receivables_total: round2(receivables),
        overdue_crediario: overdueCrediario
      },
      cash_register: cashSummary,
      chart_7days: days,
      payment_mix: paymentMix.map(p => ({ ...p, total: round2(p.total) })),
      top_products: topProducts.map(p => ({ ...p, qty: round3(p.qty), revenue: round2(p.revenue) })),
      low_stock: lowStock,
      recent_sales: recentSales
    });
  }

  // --- CATEGORIAS ---
  if (method === 'GET' && pathname === '/api/categories') {
    const rows = db.prepare(`
      SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.active = 1) AS product_count
      FROM categories c ORDER BY c.name ASC
    `).all();
    return sendJson(res, 200, rows);
  }
  if (method === 'POST' && pathname === '/api/categories') {
    const b = await parseBody(req);
    const name = String(b.name || '').trim();
    if (!name) throw new HttpError(400, 'Informe o nome da categoria.');
    const resIns = db.prepare('INSERT INTO categories (name, color, description) VALUES (?, ?, ?)').run(
      name, b.color || '#2563eb', String(b.description || '').trim()
    );
    return sendJson(res, 201, db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(resIns.lastInsertRowid)));
  }
  const catMatch = pathname.match(/^\/api\/categories\/(\d+)$/);
  if (catMatch) {
    const id = Number(catMatch[1]);
    if (method === 'PUT') {
      const b = await parseBody(req);
      const name = String(b.name || '').trim();
      if (!name) throw new HttpError(400, 'Informe o nome da categoria.');
      db.prepare('UPDATE categories SET name = ?, color = ?, description = ?, active = ? WHERE id = ?').run(
        name, b.color || '#2563eb', String(b.description || '').trim(), b.active === 0 ? 0 : 1, id
      );
      return sendJson(res, 200, db.prepare('SELECT * FROM categories WHERE id = ?').get(id));
    }
    if (method === 'DELETE') {
      requireAdmin(req);
      db.prepare('DELETE FROM categories WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }
  }

  // --- FORNECEDORES ---
  if (method === 'GET' && pathname === '/api/suppliers') {
    const q = String(params.get('q') || '').trim();
    let sql = `
      SELECT s.*, (SELECT COUNT(*) FROM products p WHERE p.supplier_id = s.id AND p.active = 1) AS product_count
      FROM suppliers s
    `;
    const args = [];
    if (q) {
      sql += ' WHERE s.name LIKE ? OR s.trade_name LIKE ? OR s.cnpj LIKE ? OR s.phone LIKE ?';
      const like = `%${q}%`;
      args.push(like, like, like, like);
    }
    sql += ' ORDER BY s.name ASC';
    return sendJson(res, 200, db.prepare(sql).all(...args));
  }
  if (method === 'POST' && pathname === '/api/suppliers') {
    const b = await parseBody(req);
    const name = String(b.name || '').trim();
    if (!name) throw new HttpError(400, 'Informe o nome do fornecedor.');
    const r = db.prepare(`
      INSERT INTO suppliers (name, trade_name, cnpj, phone, email, contact_name, address, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      name, b.trade_name || '', b.cnpj || '', b.phone || '',
      b.email || '', b.contact_name || '', b.address || '', b.notes || ''
    );
    return sendJson(res, 201, db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(r.lastInsertRowid)));
  }
  const supMatch = pathname.match(/^\/api\/suppliers\/(\d+)$/);
  if (supMatch) {
    const id = Number(supMatch[1]);
    if (method === 'PUT') {
      const b = await parseBody(req);
      const name = String(b.name || '').trim();
      if (!name) throw new HttpError(400, 'Informe o nome do fornecedor.');
      db.prepare(`
        UPDATE suppliers SET name=?, trade_name=?, cnpj=?, phone=?, email=?, contact_name=?, address=?, notes=?, active=?
        WHERE id=?
      `).run(name, b.trade_name || '', b.cnpj || '', b.phone || '', b.email || '', b.contact_name || '', b.address || '', b.notes || '', b.active === 0 ? 0 : 1, id);
      return sendJson(res, 200, db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id));
    }
    if (method === 'DELETE') {
      requireAdmin(req);
      db.prepare('DELETE FROM suppliers WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }
  }

  // --- CLIENTES ---
  if (method === 'GET' && pathname === '/api/customers') {
    const q = String(params.get('q') || '').trim();
    const onlyOverdue = params.get('overdue') === '1';
    const today = todayIso();
    let sql = `
      SELECT c.*,
             (SELECT COUNT(*) FROM sales s WHERE s.customer_id = c.id AND s.status = 'concluida') AS sales_count,
             (SELECT COALESCE(SUM(s.total), 0) FROM sales s WHERE s.customer_id = c.id AND s.status = 'concluida') AS total_spent,
             (SELECT COUNT(*) FROM customer_installments ci WHERE ci.customer_id = c.id AND ci.status IN ('pendente','parcial') AND ci.due_date < ?) AS overdue_count,
             (SELECT COALESCE(SUM(ci.amount - ci.paid_amount), 0) FROM customer_installments ci WHERE ci.customer_id = c.id AND ci.status IN ('pendente','parcial') AND ci.due_date < ?) AS overdue_total,
             (SELECT COUNT(*) FROM customer_installments ci WHERE ci.customer_id = c.id AND ci.status IN ('pendente','parcial')) AS open_installments_count
      FROM customers c
      WHERE 1=1
    `;
    const args = [today, today];
    if (q) {
      sql += ' AND (c.name LIKE ? OR c.cpf_cnpj LIKE ? OR c.phone LIKE ?)';
      const like = `%${q}%`;
      args.push(like, like, like);
    }
    if (onlyOverdue) {
      sql += " AND EXISTS (SELECT 1 FROM customer_installments ci WHERE ci.customer_id = c.id AND ci.status IN ('pendente','parcial') AND ci.due_date < ?)";
      args.push(today);
    }
    sql += ' ORDER BY overdue_count DESC, c.name ASC';
    return sendJson(res, 200, db.prepare(sql).all(...args).map(r => ({
      ...r,
      total_spent: round2(r.total_spent),
      overdue_total: round2(r.overdue_total)
    })));
  }
  if (method === 'POST' && pathname === '/api/customers') {
    const b = await parseBody(req);
    const name = String(b.name || '').trim();
    if (!name) throw new HttpError(400, 'Informe o nome do cliente.');
    const r = db.prepare(`
      INSERT INTO customers (name, cpf_cnpj, phone, email, address, credit_limit, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(name, b.cpf_cnpj || '', b.phone || '', b.email || '', b.address || '', round2(b.credit_limit || 0), b.notes || '');
    return sendJson(res, 201, db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(r.lastInsertRowid)));
  }
  const custPayMatch = pathname.match(/^\/api\/customers\/(\d+)\/pay-debt$/);
  if (custPayMatch && method === 'POST') {
    const id = Number(custPayMatch[1]);
    const b = await parseBody(req);
    const amount = round2(b.amount);
    const payMethod = b.method || 'dinheiro';
    const installmentId = b.installment_id ? Number(b.installment_id) : null;
    if (amount <= 0) throw new HttpError(400, 'Informe um valor maior que zero.');
    const result = runTx(() => {
      const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
      if (!cust) throw new HttpError(404, 'Cliente não encontrado.');
      if (amount > cust.balance_due + 0.01) {
        throw new HttpError(400, 'O valor é maior que o saldo devedor do cliente.');
      }
      const ts = nowLocalSql();
      let desc = `Pagamento crediário - ${cust.name}`;

      if (installmentId) {
        const inst = db.prepare(`
          SELECT ci.*, s.code AS sale_code
          FROM customer_installments ci
          JOIN sales s ON s.id = ci.sale_id
          WHERE ci.id = ? AND ci.customer_id = ?
        `).get(installmentId, id);
        if (!inst) throw new HttpError(404, 'Parcela não encontrada.');
        if (inst.status === 'pago' || inst.status === 'cancelado') {
          throw new HttpError(400, 'Esta parcela já está quitada ou cancelada.');
        }
        const rem = round2(inst.amount - inst.paid_amount);
        if (amount > rem + 0.01) {
          throw new HttpError(400, `O valor informado é maior que o saldo da parcela (R$ ${rem.toFixed(2)}).`);
        }
        const newPaid = round2(inst.paid_amount + amount);
        const newStatus = newPaid >= inst.amount - 0.01 ? 'pago' : 'parcial';
        db.prepare(`
          UPDATE customer_installments
          SET paid_amount = ?, status = ?, paid_at = ?, payment_method = ?
          WHERE id = ?
        `).run(newStatus === 'pago' ? inst.amount : newPaid, newStatus, newStatus === 'pago' ? ts : null, payMethod, inst.id);
        desc = `Parcela ${inst.installment_number}/${inst.total_installments} (${inst.sale_code}) - ${cust.name}`;
      } else {
        // Baixa FIFO automática nas parcelas pendentes mais antigas
        let left = amount;
        const openInsts = db.prepare(`
          SELECT * FROM customer_installments
          WHERE customer_id = ? AND status IN ('pendente', 'parcial')
          ORDER BY due_date ASC, id ASC
        `).all(id);
        for (const inst of openInsts) {
          if (left <= 0.009) break;
          const rem = round2(inst.amount - inst.paid_amount);
          const apply = Math.min(left, rem);
          const newPaid = round2(inst.paid_amount + apply);
          const newStatus = newPaid >= inst.amount - 0.01 ? 'pago' : 'parcial';
          db.prepare(`
            UPDATE customer_installments
            SET paid_amount = ?, status = ?, paid_at = ?, payment_method = ?
            WHERE id = ?
          `).run(newStatus === 'pago' ? inst.amount : newPaid, newStatus, newStatus === 'pago' ? ts : null, payMethod, inst.id);
          left = round2(left - apply);
        }
      }

      const newBalance = Math.max(0, round2(cust.balance_due - amount));
      db.prepare('UPDATE customers SET balance_due = ? WHERE id = ?').run(newBalance, id);
      const openReg = getOpenCashRegister();
      db.prepare(`
        INSERT INTO financial_entries (type, category, description, amount, payment_method, status, paid_at, cash_register_id, customer_id, user_id, notes)
        VALUES ('entrada', 'Recebimento Crediário', ?, ?, ?, 'pago', ?, ?, ?, ?, ?)
      `).run(desc, amount, payMethod, ts, openReg ? openReg.id : null, id, user.id, b.notes || '');
      if (openReg && payMethod === 'dinheiro') {
        db.prepare('UPDATE cash_registers SET expected_cash = expected_cash + ? WHERE id = ?').run(amount, openReg.id);
      }
      return {
        customer: db.prepare('SELECT * FROM customers WHERE id = ?').get(id),
        overdue_crediario: getOverdueSummary()
      };
    });
    return sendJson(res, 200, result);
  }
  const custHistMatch = pathname.match(/^\/api\/customers\/(\d+)\/history$/);
  if (custHistMatch && method === 'GET') {
    const id = Number(custHistMatch[1]);
    const today = todayIso();
    const sales = db.prepare(`
      SELECT s.id, s.code, s.total, s.status, s.created_at,
             (SELECT GROUP_CONCAT(method, ', ') FROM sale_payments WHERE sale_id = s.id) AS methods
      FROM sales s WHERE s.customer_id = ? ORDER BY s.id DESC LIMIT 50
    `).all(id);
    const installments = db.prepare(`
      SELECT ci.*, s.code AS sale_code,
             CAST(julianday(?) - julianday(ci.due_date) AS INTEGER) AS days_overdue
      FROM customer_installments ci
      JOIN sales s ON s.id = ci.sale_id
      WHERE ci.customer_id = ?
      ORDER BY
        CASE WHEN ci.status IN ('pendente','parcial') AND ci.due_date < ? THEN 0
             WHEN ci.status IN ('pendente','parcial') THEN 1
             ELSE 2 END,
        ci.due_date ASC, ci.installment_number ASC
      LIMIT 150
    `).all(today, id, today).map(r => ({
      ...r,
      remaining: round2(r.amount - r.paid_amount),
      is_overdue: (r.status === 'pendente' || r.status === 'parcial') && r.due_date < today,
      is_due_today: (r.status === 'pendente' || r.status === 'parcial') && r.due_date === today,
      days_overdue: Math.max(0, Number(r.days_overdue || 0))
    }));
    const payments = db.prepare(`
      SELECT id, description, amount, payment_method, created_at
      FROM financial_entries
      WHERE customer_id = ? AND category = 'Recebimento Crediário'
      ORDER BY id DESC LIMIT 50
    `).all(id);
    return sendJson(res, 200, { sales, installments, payments });
  }
  const custMatch = pathname.match(/^\/api\/customers\/(\d+)$/);
  if (custMatch) {
    const id = Number(custMatch[1]);
    if (method === 'PUT') {
      const b = await parseBody(req);
      const name = String(b.name || '').trim();
      if (!name) throw new HttpError(400, 'Informe o nome do cliente.');
      db.prepare(`
        UPDATE customers SET name=?, cpf_cnpj=?, phone=?, email=?, address=?, credit_limit=?, notes=?, active=?
        WHERE id=?
      `).run(name, b.cpf_cnpj || '', b.phone || '', b.email || '', b.address || '', round2(b.credit_limit || 0), b.notes || '', b.active === 0 ? 0 : 1, id);
      return sendJson(res, 200, db.prepare('SELECT * FROM customers WHERE id = ?').get(id));
    }
    if (method === 'DELETE') {
      requireAdmin(req);
      db.prepare('DELETE FROM customers WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }
  }

  // --- PRODUTOS ---
  if (method === 'GET' && pathname === '/api/products/generate-barcode') {
    return sendJson(res, 200, { barcode: nextBarcode() });
  }

  if (method === 'GET' && pathname === '/api/products') {
    const q = String(params.get('q') || '').trim();
    const categoryId = params.get('category_id');
    const supplierId = params.get('supplier_id');
    const stockStatus = params.get('stock_status');
    const includeInactive = params.get('include_inactive') === '1';

    let sql = `
      SELECT p.*, c.name AS category_name, c.color AS category_color, s.name AS supplier_name
      FROM products p
      LEFT JOIN categories c ON c.id = p.category_id
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE 1=1
    `;
    const args = [];
    if (!includeInactive) sql += ' AND p.active = 1';
    if (q) {
      sql += ' AND (p.name LIKE ? OR p.barcode LIKE ? OR p.sku LIKE ? OR p.description LIKE ?)';
      const like = `%${q}%`;
      args.push(like, like, like, like);
    }
    if (categoryId) { sql += ' AND p.category_id = ?'; args.push(Number(categoryId)); }
    if (supplierId) { sql += ' AND p.supplier_id = ?'; args.push(Number(supplierId)); }
    if (stockStatus === 'low') sql += ' AND p.stock > 0 AND p.stock <= p.min_stock';
    if (stockStatus === 'out') sql += ' AND p.stock <= 0';
    if (stockStatus === 'ok') sql += ' AND p.stock > p.min_stock';
    if (stockStatus === 'alert') sql += ' AND p.stock <= p.min_stock';
    sql += ' ORDER BY p.name ASC';
    return sendJson(res, 200, db.prepare(sql).all(...args));
  }

  if (method === 'POST' && pathname === '/api/products') {
    const b = await parseBody(req);
    const name = String(b.name || '').trim();
    if (!name) throw new HttpError(400, 'Informe o nome do produto.');
    const barcode = String(b.barcode || '').trim() || nextBarcode();
    const sku = String(b.sku || '').trim() || null;
    const cost = round2(b.cost_price);
    const sale = round2(b.sale_price);
    const promo = b.promo_price !== null && b.promo_price !== '' && b.promo_price !== undefined ? round2(b.promo_price) : null;
    const stock = round3(b.stock || 0);
    const minStock = round3(b.min_stock || 0);

    const created = runTx(() => {
      const r = db.prepare(`
        INSERT INTO products (sku, barcode, name, description, category_id, supplier_id, unit, cost_price, sale_price, promo_price, stock, min_stock, location, ncm, color, active)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `).run(
        sku, barcode, name, String(b.description || '').trim(),
        b.category_id ? Number(b.category_id) : null,
        b.supplier_id ? Number(b.supplier_id) : null,
        String(b.unit || 'UN').toUpperCase(),
        cost, sale, promo, stock, minStock,
        String(b.location || '').trim(),
        String(b.ncm || '').trim(),
        b.color || '#2563eb'
      );
      const prodId = Number(r.lastInsertRowid);
      if (stock > 0) {
        db.prepare(`
          INSERT INTO stock_movements (product_id, type, quantity, previous_stock, new_stock, unit_cost, reason, supplier_id, user_id)
          VALUES (?, 'entrada', ?, 0, ?, ?, 'Saldo inicial no cadastro', ?, ?)
        `).run(prodId, stock, stock, cost, b.supplier_id ? Number(b.supplier_id) : null, user.id);
      }
      return db.prepare(`
        SELECT p.*, c.name AS category_name, s.name AS supplier_name
        FROM products p
        LEFT JOIN categories c ON c.id = p.category_id
        LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.id = ?
      `).get(prodId);
    });
    return sendJson(res, 201, created);
  }

  if (method === 'POST' && pathname === '/api/products/import') {
    const b = await parseBody(req);
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) throw new HttpError(400, 'Nenhum produto para importar.');
    let created = 0;
    let updated = 0;
    runTx(() => {
      for (const it of items) {
        const name = String(it.name || '').trim();
        if (!name) continue;
        const barcode = String(it.barcode || '').trim() || nextBarcode();
        const existing = db.prepare('SELECT id FROM products WHERE barcode = ?').get(barcode);
        let catId = null;
        if (it.category) {
          const catName = String(it.category).trim();
          let c = db.prepare('SELECT id FROM categories WHERE LOWER(name) = LOWER(?)').get(catName);
          if (!c) {
            const cr = db.prepare('INSERT INTO categories (name, color) VALUES (?, ?)').run(catName, '#2563eb');
            catId = Number(cr.lastInsertRowid);
          } else {
            catId = c.id;
          }
        }
        const cost = round2(it.cost_price || 0);
        const sale = round2(it.sale_price || 0);
        const stock = round3(it.stock || 0);
        const minStock = round3(it.min_stock || 0);
        const unit = String(it.unit || 'UN').toUpperCase();
        if (existing) {
          db.prepare(`
            UPDATE products SET name=?, unit=?, cost_price=?, sale_price=?, min_stock=?, category_id=COALESCE(?, category_id), updated_at=datetime('now','localtime')
            WHERE id=?
          `).run(name, unit, cost, sale, minStock, catId, existing.id);
          updated++;
        } else {
          const r = db.prepare(`
            INSERT INTO products (sku, barcode, name, category_id, unit, cost_price, sale_price, stock, min_stock, location, ncm)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(it.sku ? String(it.sku).trim() : null, barcode, name, catId, unit, cost, sale, stock, minStock, it.location || '', it.ncm || '');
          if (stock > 0) {
            db.prepare(`
              INSERT INTO stock_movements (product_id, type, quantity, previous_stock, new_stock, unit_cost, reason, user_id)
              VALUES (?, 'entrada', ?, 0, ?, ?, 'Importação CSV', ?)
            `).run(Number(r.lastInsertRowid), stock, stock, cost, user.id);
          }
          created++;
        }
      }
    });
    return sendJson(res, 200, { created, updated });
  }

  const prodKardexMatch = pathname.match(/^\/api\/products\/(\d+)\/kardex$/);
  if (prodKardexMatch && method === 'GET') {
    const id = Number(prodKardexMatch[1]);
    const rows = db.prepare(`
      SELECT sm.*, u.name AS user_name, s.name AS supplier_name, sb.code AS batch_code, sl.code AS sale_code
      FROM stock_movements sm
      JOIN users u ON u.id = sm.user_id
      LEFT JOIN suppliers s ON s.id = sm.supplier_id
      LEFT JOIN stock_batches sb ON sb.id = sm.batch_id
      LEFT JOIN sales sl ON sl.id = sm.sale_id
      WHERE sm.product_id = ?
      ORDER BY sm.id DESC
      LIMIT 200
    `).all(id);
    return sendJson(res, 200, rows);
  }

  const prodAdjustMatch = pathname.match(/^\/api\/products\/(\d+)\/adjust-stock$/);
  if (prodAdjustMatch && method === 'POST') {
    const id = Number(prodAdjustMatch[1]);
    const b = await parseBody(req);
    const mode = b.mode || 'set'; // set | add | sub
    const qty = round3(b.quantity);
    const reason = String(b.reason || '').trim() || 'Ajuste manual de estoque';
    if (qty < 0) throw new HttpError(400, 'A quantidade não pode ser negativa.');

    const updated = runTx(() => {
      const p = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      if (!p) throw new HttpError(404, 'Produto não encontrado.');
      const prev = round3(p.stock);
      let next = prev;
      let type = 'ajuste';
      if (mode === 'set') { next = qty; type = 'ajuste'; }
      if (mode === 'add') { next = round3(prev + qty); type = 'entrada'; }
      if (mode === 'sub') { next = round3(prev - qty); type = 'saida'; }
      const diff = round3(next - prev);
      db.prepare(`UPDATE products SET stock = ?, updated_at = datetime('now','localtime') WHERE id = ?`).run(next, id);
      db.prepare(`
        INSERT INTO stock_movements (product_id, type, quantity, previous_stock, new_stock, unit_cost, reason, user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, type, mode === 'set' ? diff : (mode === 'sub' ? -Math.abs(qty) : Math.abs(qty)), prev, next, p.cost_price, reason, user.id);
      return db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    });
    return sendJson(res, 200, updated);
  }

  const prodMatch = pathname.match(/^\/api\/products\/(\d+)$/);
  if (prodMatch) {
    const id = Number(prodMatch[1]);
    if (method === 'GET') {
      const p = db.prepare(`
        SELECT p.*, c.name AS category_name, s.name AS supplier_name
        FROM products p
        LEFT JOIN categories c ON c.id = p.category_id
        LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.id = ?
      `).get(id);
      if (!p) throw new HttpError(404, 'Produto não encontrado.');
      return sendJson(res, 200, p);
    }
    if (method === 'PUT') {
      const b = await parseBody(req);
      const name = String(b.name || '').trim();
      if (!name) throw new HttpError(400, 'Informe o nome do produto.');
      const barcode = String(b.barcode || '').trim() || nextBarcode();
      const sku = String(b.sku || '').trim() || null;
      const promo = b.promo_price !== null && b.promo_price !== '' && b.promo_price !== undefined ? round2(b.promo_price) : null;
      db.prepare(`
        UPDATE products SET
          sku=?, barcode=?, name=?, description=?, category_id=?, supplier_id=?,
          unit=?, cost_price=?, sale_price=?, promo_price=?, min_stock=?,
          location=?, ncm=?, color=?, active=?, updated_at=datetime('now','localtime')
        WHERE id=?
      `).run(
        sku, barcode, name, String(b.description || '').trim(),
        b.category_id ? Number(b.category_id) : null,
        b.supplier_id ? Number(b.supplier_id) : null,
        String(b.unit || 'UN').toUpperCase(),
        round2(b.cost_price), round2(b.sale_price), promo, round3(b.min_stock || 0),
        String(b.location || '').trim(), String(b.ncm || '').trim(),
        b.color || '#2563eb', b.active === 0 ? 0 : 1, id
      );
      return sendJson(res, 200, db.prepare(`
        SELECT p.*, c.name AS category_name, s.name AS supplier_name
        FROM products p
        LEFT JOIN categories c ON c.id = p.category_id
        LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.id = ?
      `).get(id));
    }
    if (method === 'DELETE') {
      requireAdmin(req);
      db.prepare('UPDATE products SET active = 0, updated_at = datetime(\'now\',\'localtime\') WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }
  }

  // --- CAIXA ---
  if (method === 'GET' && pathname === '/api/cash-register/current') {
    const reg = getOpenCashRegister();
    return sendJson(res, 200, reg ? computeCashRegisterSummary(reg.id) : null);
  }
  if (method === 'GET' && pathname === '/api/cash-register/history') {
    const rows = db.prepare(`
      SELECT cr.*, u.name AS user_name
      FROM cash_registers cr
      JOIN users u ON u.id = cr.user_id
      ORDER BY cr.id DESC LIMIT 50
    `).all();
    return sendJson(res, 200, rows);
  }
  if (method === 'POST' && pathname === '/api/cash-register/open') {
    const b = await parseBody(req);
    const existing = getOpenCashRegister();
    if (existing) throw new HttpError(400, 'Já existe um caixa aberto.');
    const amount = round2(b.opening_amount || 0);
    if (amount < 0) throw new HttpError(400, 'Fundo de troco inválido.');
    const r = db.prepare(`
      INSERT INTO cash_registers (user_id, status, opening_amount, expected_cash, notes)
      VALUES (?, 'aberto', ?, ?, ?)
    `).run(user.id, amount, amount, String(b.notes || '').trim());
    return sendJson(res, 201, computeCashRegisterSummary(Number(r.lastInsertRowid)));
  }
  if (method === 'POST' && pathname === '/api/cash-register/movement') {
    const b = await parseBody(req);
    const reg = getOpenCashRegister();
    if (!reg) throw new HttpError(400, 'Abra o caixa antes de registrar sangria ou suprimento.');
    const type = b.type;
    if (!['sangria', 'suprimento'].includes(type)) throw new HttpError(400, 'Tipo inválido.');
    const amount = round2(b.amount);
    if (amount <= 0) throw new HttpError(400, 'Informe um valor maior que zero.');
    const desc = String(b.description || '').trim() || (type === 'sangria' ? 'Sangria de caixa' : 'Suprimento de caixa');
    runTx(() => {
      db.prepare(`
        INSERT INTO financial_entries (type, category, description, amount, payment_method, status, paid_at, cash_register_id, user_id, notes)
        VALUES (?, ?, ?, ?, 'dinheiro', 'pago', ?, ?, ?, ?)
      `).run(type, type === 'sangria' ? 'Sangria de Caixa' : 'Suprimento de Caixa', desc, amount, nowLocalSql(), reg.id, user.id, String(b.notes || '').trim());
      const delta = type === 'suprimento' ? amount : -amount;
      db.prepare('UPDATE cash_registers SET expected_cash = expected_cash + ? WHERE id = ?').run(delta, reg.id);
    });
    return sendJson(res, 201, computeCashRegisterSummary(reg.id));
  }
  if (method === 'POST' && pathname === '/api/cash-register/close') {
    const b = await parseBody(req);
    const reg = getOpenCashRegister();
    if (!reg) throw new HttpError(400, 'Não há caixa aberto.');
    const summary = computeCashRegisterSummary(reg.id);
    const counted = round2(b.counted_cash ?? summary.expected_cash_live);
    const diff = round2(counted - summary.expected_cash_live);
    db.prepare(`
      UPDATE cash_registers
      SET status = 'fechado', closed_at = ?, expected_cash = ?, counted_cash = ?, difference = ?, closing_notes = ?
      WHERE id = ?
    `).run(nowLocalSql(), summary.expected_cash_live, counted, diff, String(b.notes || '').trim(), reg.id);
    return sendJson(res, 200, computeCashRegisterSummary(reg.id));
  }

  // --- VENDAS SUSPENSAS ---
  if (method === 'GET' && pathname === '/api/suspended-sales') {
    const rows = db.prepare(`
      SELECT ss.*, u.name AS user_name, c.name AS customer_name
      FROM suspended_sales ss
      JOIN users u ON u.id = ss.user_id
      LEFT JOIN customers c ON c.id = ss.customer_id
      ORDER BY ss.id DESC
    `).all();
    return sendJson(res, 200, rows);
  }
  if (method === 'POST' && pathname === '/api/suspended-sales') {
    const b = await parseBody(req);
    const label = String(b.label || '').trim() || `Venda ${nowLocalSql().slice(11, 16)}`;
    if (!b.payload || !Array.isArray(b.payload.items) || !b.payload.items.length) {
      throw new HttpError(400, 'Carrinho vazio.');
    }
    const r = db.prepare(`
      INSERT INTO suspended_sales (label, user_id, customer_id, payload_json)
      VALUES (?, ?, ?, ?)
    `).run(label, user.id, b.customer_id ? Number(b.customer_id) : null, JSON.stringify(b.payload));
    return sendJson(res, 201, db.prepare('SELECT * FROM suspended_sales WHERE id = ?').get(Number(r.lastInsertRowid)));
  }
  const suspMatch = pathname.match(/^\/api\/suspended-sales\/(\d+)$/);
  if (suspMatch && method === 'DELETE') {
    db.prepare('DELETE FROM suspended_sales WHERE id = ?').run(Number(suspMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  // --- VENDAS ---
  if (method === 'GET' && pathname === '/api/sales') {
    const { startTs, endTs } = getDateRange(params, 30);
    const q = String(params.get('q') || '').trim();
    const status = params.get('status') || '';
    const payMethod = params.get('method') || '';
    const allDates = params.get('all_dates') === '1';

    let sql = `
      SELECT s.*, u.name AS user_name, c.name AS customer_name,
             (SELECT GROUP_CONCAT(method, ', ') FROM sale_payments WHERE sale_id = s.id) AS methods,
             (SELECT COALESCE(SUM(quantity), 0) FROM sale_items WHERE sale_id = s.id) AS items_count
      FROM sales s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN customers c ON c.id = s.customer_id
      WHERE 1=1
    `;
    const args = [];
    if (!allDates) {
      sql += ' AND s.created_at BETWEEN ? AND ?';
      args.push(startTs, endTs);
    }
    if (status) { sql += ' AND s.status = ?'; args.push(status); }
    if (payMethod) {
      sql += ' AND EXISTS (SELECT 1 FROM sale_payments sp WHERE sp.sale_id = s.id AND sp.method = ?)';
      args.push(payMethod);
    }
    if (q) {
      sql += ' AND (s.code LIKE ? OR c.name LIKE ? OR s.customer_doc LIKE ?)';
      const like = `%${q}%`;
      args.push(like, like, like);
    }
    sql += ' ORDER BY s.id DESC LIMIT 300';
    return sendJson(res, 200, db.prepare(sql).all(...args));
  }

  if (method === 'POST' && pathname === '/api/sales') {
    const b = await parseBody(req);
    const items = Array.isArray(b.items) ? b.items : [];
    const payments = Array.isArray(b.payments) ? b.payments : [];
    if (!items.length) throw new HttpError(400, 'Adicione pelo menos um item à venda.');
    if (!payments.length) throw new HttpError(400, 'Informe a forma de pagamento.');

    const requireOpenCash = getSetting('require_open_cash', '1') === '1';
    const allowNegative = getSetting('allow_negative_stock', '1') === '1';
    const openReg = getOpenCashRegister();
    if (requireOpenCash && !openReg) {
      throw new HttpError(400, 'Abra o caixa antes de finalizar vendas.');
    }

    const saleCreated = runTx(() => {
      let subtotal = 0;
      let totalCost = 0;
      const preparedItems = [];

      for (const it of items) {
        const qty = round3(it.quantity);
        if (qty <= 0) throw new HttpError(400, 'Quantidade inválida em um dos itens.');
        const prod = it.product_id ? db.prepare('SELECT * FROM products WHERE id = ?').get(Number(it.product_id)) : null;
        if (prod && !allowNegative && prod.stock < qty) {
          throw new HttpError(400, `Estoque insuficiente para "${prod.name}" (disponível: ${prod.stock} ${prod.unit}).`);
        }
        const unitPrice = round2(it.unit_price ?? (prod ? (prod.promo_price || prod.sale_price) : 0));
        const unitCost = round2(prod ? prod.cost_price : 0);
        const itemDiscount = round2(it.discount || 0);
        const lineGross = round2(unitPrice * qty);
        const lineTotal = round2(Math.max(0, lineGross - itemDiscount));
        subtotal += lineTotal;
        totalCost += unitCost * qty;
        preparedItems.push({
          product: prod,
          product_id: prod ? prod.id : null,
          name: String(it.name || (prod ? prod.name : 'Item avulso')),
          barcode: prod ? (prod.barcode || '') : '',
          sku: prod ? (prod.sku || '') : '',
          unit: String(it.unit || (prod ? prod.unit : 'UN')),
          quantity: qty,
          unit_price: unitPrice,
          unit_cost: unitCost,
          discount: itemDiscount,
          total: lineTotal
        });
      }

      subtotal = round2(subtotal);
      totalCost = round2(totalCost);
      const discount = round2(b.discount || 0);
      const surcharge = round2(b.surcharge || 0);
      const total = round2(Math.max(0, subtotal - discount + surcharge));

      let paidTotal = 0;
      let changeAmount = 0;
      let crediarioAmount = 0;
      let cashAmountApplied = 0;

      const cleanPayments = [];
      for (const p of payments) {
        const m = p.method;
        if (!['dinheiro', 'pix', 'debito', 'credito', 'crediario'].includes(m)) {
          throw new HttpError(400, 'Forma de pagamento inválida.');
        }
        const amt = round2(p.amount);
        if (amt <= 0) continue;
        const received = m === 'dinheiro' ? round2(p.received ?? amt) : null;
        if (m === 'dinheiro' && received > amt) {
          changeAmount = round2(changeAmount + (received - amt));
        }
        if (m === 'dinheiro') cashAmountApplied = round2(cashAmountApplied + amt);
        if (m === 'crediario') crediarioAmount = round2(crediarioAmount + amt);
        paidTotal = round2(paidTotal + amt);
        cleanPayments.push({ method: m, amount: amt, installments: Math.max(1, Number(p.installments || 1)), received });
      }

      if (Math.abs(paidTotal - total) > 0.05) {
        throw new HttpError(400, `A soma dos pagamentos (R$ ${paidTotal.toFixed(2)}) não bate com o total da venda (R$ ${total.toFixed(2)}).`);
      }

      const customerId = b.customer_id ? Number(b.customer_id) : null;
      if (crediarioAmount > 0) {
        if (!customerId) throw new HttpError(400, 'Selecione um cliente para vendas no Crediário/Fiado.');
        const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
        if (!cust) throw new HttpError(404, 'Cliente não encontrado.');
        if (cust.credit_limit > 0 && round2(cust.balance_due + crediarioAmount) > cust.credit_limit + 0.01) {
          throw new HttpError(400, `Limite de crédito excedido para ${cust.name} (disponível: R$ ${round2(cust.credit_limit - cust.balance_due).toFixed(2)}).`);
        }
        db.prepare('UPDATE customers SET balance_due = balance_due + ? WHERE id = ?').run(crediarioAmount, customerId);
      }

      const code = nextSaleCode();
      const ts = nowLocalSql();
      const saleRes = db.prepare(`
        INSERT INTO sales (code, cash_register_id, user_id, customer_id, customer_doc, subtotal, discount, surcharge, total, total_cost, change_amount, status, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'concluida', ?, ?)
      `).run(
        code, openReg ? openReg.id : null, user.id, customerId,
        String(b.customer_doc || '').trim(),
        subtotal, discount, surcharge, total, totalCost, changeAmount,
        String(b.notes || '').trim(), ts
      );
      const saleId = Number(saleRes.lastInsertRowid);

      const insItem = db.prepare(`
        INSERT INTO sale_items (sale_id, product_id, product_name, product_barcode, product_sku, unit, quantity, unit_price, unit_cost, discount, total)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insMov = db.prepare(`
        INSERT INTO stock_movements (product_id, type, quantity, previous_stock, new_stock, unit_cost, reason, sale_id, user_id, created_at)
        VALUES (?, 'venda', ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const it of preparedItems) {
        insItem.run(saleId, it.product_id, it.name, it.barcode, it.sku, it.unit, it.quantity, it.unit_price, it.unit_cost, it.discount, it.total);
        if (it.product) {
          const prev = round3(it.product.stock);
          const next = round3(prev - it.quantity);
          db.prepare('UPDATE products SET stock = ?, updated_at = datetime(\'now\',\'localtime\') WHERE id = ?').run(next, it.product.id);
          insMov.run(it.product.id, -it.quantity, prev, next, it.unit_cost, `Venda ${code}`, saleId, user.id, ts);
        }
      }

      const insPay = db.prepare(`
        INSERT INTO sale_payments (sale_id, method, amount, installments, received)
        VALUES (?, ?, ?, ?, ?)
      `);
      const insFin = db.prepare(`
        INSERT INTO financial_entries (type, category, description, amount, payment_method, status, paid_at, cash_register_id, sale_id, customer_id, user_id, created_at)
        VALUES ('entrada', 'Vendas PDV', ?, ?, ?, 'pago', ?, ?, ?, ?, ?, ?)
      `);
      for (const p of cleanPayments) {
        insPay.run(saleId, p.method, p.amount, p.installments, p.received);
        if (p.method !== 'crediario') {
          insFin.run(`Venda ${code}`, p.amount, p.method, ts, openReg ? openReg.id : null, saleId, customerId, user.id, ts);
        }
      }

      // Gera parcelas / agendamento de vencimento no histórico do cliente
      if (crediarioAmount > 0 && customerId) {
        const plan = b.crediario_plan || null;
        const insInst = db.prepare(`
          INSERT INTO customer_installments (sale_id, customer_id, installment_number, total_installments, plan_type, amount, paid_amount, due_date, status, notes, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'pendente', ?, ?)
        `);

        if (plan && Array.isArray(plan.installments) && plan.installments.length > 0) {
          const planType = plan.mode === 'parcelado' ? 'parcelado' : 'single';
          const count = plan.installments.length;
          let sumInst = 0;
          for (let i = 0; i < count; i++) {
            const it = plan.installments[i];
            const dueDate = String(it.due_date || '').trim() || todayIso();
            let amt = round2(it.amount);
            if (i === count - 1) amt = round2(crediarioAmount - sumInst);
            sumInst = round2(sumInst + amt);
            if (amt > 0) {
              insInst.run(saleId, customerId, i + 1, count, planType, amt, dueDate, String(plan.notes || '').trim(), ts);
            }
          }
        } else {
          // Padrão: vencimento único em +30 dias
          const d = new Date();
          d.setDate(d.getDate() + 30);
          const dueIso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          insInst.run(saleId, customerId, 1, 1, 'single', crediarioAmount, dueIso, '', ts);
        }
      }

      if (openReg && cashAmountApplied > 0) {
        db.prepare('UPDATE cash_registers SET expected_cash = expected_cash + ? WHERE id = ?').run(cashAmountApplied, openReg.id);
      }

      return getSaleDetail(saleId);
    });

    return sendJson(res, 201, saleCreated);
  }

  function getSaleDetail(id) {
    const sale = db.prepare(`
      SELECT s.*, u.name AS user_name, c.name AS customer_name, c.cpf_cnpj AS customer_cpf, c.phone AS customer_phone,
             cu.name AS cancelled_by_name
      FROM sales s
      JOIN users u ON u.id = s.user_id
      LEFT JOIN customers c ON c.id = s.customer_id
      LEFT JOIN users cu ON cu.id = s.cancelled_by
      WHERE s.id = ?
    `).get(id);
    if (!sale) return null;
    sale.items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(id);
    sale.payments = db.prepare('SELECT * FROM sale_payments WHERE sale_id = ?').all(id);
    sale.installments = db.prepare('SELECT * FROM customer_installments WHERE sale_id = ? ORDER BY installment_number ASC').all(id);
    return sale;
  }

  const saleCancelMatch = pathname.match(/^\/api\/sales\/(\d+)\/cancel$/);
  if (saleCancelMatch && method === 'POST') {
    const id = Number(saleCancelMatch[1]);
    const b = await parseBody(req);
    const reason = String(b.reason || '').trim() || 'Cancelamento solicitado';

    const cancelled = runTx(() => {
      const sale = getSaleDetail(id);
      if (!sale) throw new HttpError(404, 'Venda não encontrada.');
      if (sale.status === 'cancelada') throw new HttpError(400, 'Esta venda já está cancelada.');

      const ts = nowLocalSql();
      db.prepare(`
        UPDATE sales SET status = 'cancelada', cancel_reason = ?, cancelled_at = ?, cancelled_by = ?
        WHERE id = ?
      `).run(reason, ts, user.id, id);

      // Devolve itens ao estoque
      for (const it of sale.items) {
        if (it.product_id) {
          const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(it.product_id);
          if (prod) {
            const prev = round3(prod.stock);
            const next = round3(prev + it.quantity);
            db.prepare('UPDATE products SET stock = ?, updated_at = datetime(\'now\',\'localtime\') WHERE id = ?').run(next, prod.id);
            db.prepare(`
              INSERT INTO stock_movements (product_id, type, quantity, previous_stock, new_stock, unit_cost, reason, sale_id, user_id, created_at)
              VALUES (?, 'cancelamento', ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(prod.id, it.quantity, prev, next, it.unit_cost, `Estorno ${sale.code}: ${reason}`, id, user.id, ts);
          }
        }
      }

      // Estorna crediário e cancela parcelas se houver
      for (const p of sale.payments) {
        if (p.method === 'crediario' && sale.customer_id) {
          db.prepare('UPDATE customers SET balance_due = MAX(0, balance_due - ?) WHERE id = ?').run(p.amount, sale.customer_id);
        }
        if (p.method === 'dinheiro' && sale.cash_register_id) {
          db.prepare('UPDATE cash_registers SET expected_cash = expected_cash - ? WHERE id = ?').run(p.amount, sale.cash_register_id);
        }
      }
      db.prepare("UPDATE customer_installments SET status = 'cancelado' WHERE sale_id = ? AND status IN ('pendente', 'parcial')").run(id);

      // Registra estorno financeiro
      const paidNonCredit = round2(sale.payments.filter(p => p.method !== 'crediario').reduce((s, p) => s + p.amount, 0));
      if (paidNonCredit > 0) {
        db.prepare(`
          INSERT INTO financial_entries (type, category, description, amount, payment_method, status, paid_at, cash_register_id, sale_id, customer_id, user_id, notes, created_at)
          VALUES ('saida', 'Estorno de Venda', ?, ?, 'dinheiro', 'pago', ?, ?, ?, ?, ?, ?, ?)
        `).run(`Estorno ${sale.code}`, paidNonCredit, ts, sale.cash_register_id, id, sale.customer_id, user.id, reason, ts);
      }

      return getSaleDetail(id);
    });
    return sendJson(res, 200, cancelled);
  }

  const saleMatch = pathname.match(/^\/api\/sales\/(\d+)$/);
  if (saleMatch && method === 'GET') {
    const sale = getSaleDetail(Number(saleMatch[1]));
    if (!sale) throw new HttpError(404, 'Venda não encontrada.');
    return sendJson(res, 200, sale);
  }

  // --- MOVIMENTAÇÕES DE ESTOQUE (ENTRADAS E SAÍDAS) ---
  if (method === 'GET' && pathname === '/api/stock/movements') {
    const type = params.get('type') || '';
    const q = String(params.get('q') || '').trim();
    const { startTs, endTs } = getDateRange(params, 60);
    const allDates = params.get('all_dates') === '1';

    let sql = `
      SELECT sm.*, p.name AS product_name, p.barcode AS product_barcode, p.sku AS product_sku, p.unit,
             u.name AS user_name, s.name AS supplier_name, sb.code AS batch_code, sl.code AS sale_code
      FROM stock_movements sm
      JOIN products p ON p.id = sm.product_id
      JOIN users u ON u.id = sm.user_id
      LEFT JOIN suppliers s ON s.id = sm.supplier_id
      LEFT JOIN stock_batches sb ON sb.id = sm.batch_id
      LEFT JOIN sales sl ON sl.id = sm.sale_id
      WHERE 1=1
    `;
    const args = [];
    if (!allDates) { sql += ' AND sm.created_at BETWEEN ? AND ?'; args.push(startTs, endTs); }
    if (type) { sql += ' AND sm.type = ?'; args.push(type); }
    if (q) {
      sql += ' AND (p.name LIKE ? OR p.barcode LIKE ? OR sm.reason LIKE ? OR sm.document_ref LIKE ? OR sb.code LIKE ?)';
      const like = `%${q}%`;
      args.push(like, like, like, like, like);
    }
    sql += ' ORDER BY sm.id DESC LIMIT 400';
    return sendJson(res, 200, db.prepare(sql).all(...args));
  }

  if (method === 'GET' && pathname === '/api/stock/batches') {
    const rows = db.prepare(`
      SELECT sb.*, u.name AS user_name, s.name AS supplier_name,
             (SELECT COUNT(*) FROM stock_movements sm WHERE sm.batch_id = sb.id) AS items_count
      FROM stock_batches sb
      JOIN users u ON u.id = sb.user_id
      LEFT JOIN suppliers s ON s.id = sb.supplier_id
      ORDER BY sb.id DESC LIMIT 100
    `).all();
    return sendJson(res, 200, rows);
  }

  if (method === 'POST' && pathname === '/api/stock/batch') {
    const b = await parseBody(req);
    const type = b.type; // entrada | saida | ajuste
    if (!['entrada', 'saida', 'ajuste'].includes(type)) {
      throw new HttpError(400, 'Tipo de movimentação inválido.');
    }
    const items = Array.isArray(b.items) ? b.items : [];
    if (!items.length) throw new HttpError(400, 'Adicione pelo menos um produto.');

    const result = runTx(() => {
      const code = nextBatchCode(type);
      const supplierId = b.supplier_id ? Number(b.supplier_id) : null;
      const docRef = String(b.document_ref || '').trim();
      const reason = String(b.reason || '').trim() || (type === 'entrada' ? 'Compra / Reposição' : type === 'saida' ? 'Saída manual' : 'Ajuste de inventário');
      const notes = String(b.notes || '').trim();
      const updateCostMode = b.update_cost_mode || 'weighted'; // none | replace | weighted
      const createFinancial = !!b.create_financial && type === 'entrada';

      const batchRes = db.prepare(`
        INSERT INTO stock_batches (code, type, reason, document_ref, supplier_id, user_id, total_value, notes)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      `).run(code, type, reason, docRef, supplierId, user.id, notes);
      const batchId = Number(batchRes.lastInsertRowid);

      let totalValue = 0;
      const processedItems = [];

      for (const it of items) {
        const prodId = Number(it.product_id);
        const qty = round3(it.quantity);
        if (!prodId || qty <= 0) throw new HttpError(400, 'Produto ou quantidade inválidos.');
        const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(prodId);
        if (!prod) throw new HttpError(404, 'Produto não encontrado.');

        const unitCost = round2(it.unit_cost !== undefined && it.unit_cost !== '' ? it.unit_cost : prod.cost_price);
        const prev = round3(prod.stock);
        let next = prev;
        let movQty = qty;
        let newCost = prod.cost_price;

        if (type === 'entrada') {
          next = round3(prev + qty);
          movQty = qty;
          totalValue += qty * unitCost;
          if (updateCostMode === 'replace' && unitCost > 0) {
            newCost = unitCost;
          } else if (updateCostMode === 'weighted' && unitCost > 0) {
            if (prev > 0) {
              newCost = round2(((prev * prod.cost_price) + (qty * unitCost)) / (prev + qty));
            } else {
              newCost = unitCost;
            }
          }
        } else if (type === 'saida') {
          next = round3(prev - qty);
          movQty = -qty;
          totalValue += qty * prod.cost_price;
        } else {
          next = qty;
          movQty = round3(qty - prev);
          totalValue += Math.abs(movQty) * prod.cost_price;
        }

        const newSale = it.sale_price !== undefined && it.sale_price !== '' && Number(it.sale_price) > 0
          ? round2(it.sale_price)
          : prod.sale_price;

        db.prepare(`
          UPDATE products SET stock = ?, cost_price = ?, sale_price = ?, updated_at = datetime('now','localtime')
          WHERE id = ?
        `).run(next, newCost, newSale, prodId);

        db.prepare(`
          INSERT INTO stock_movements (batch_id, product_id, type, quantity, previous_stock, new_stock, unit_cost, reason, document_ref, supplier_id, user_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(batchId, prodId, type, movQty, prev, next, unitCost, reason, docRef, supplierId, user.id);

        processedItems.push({ product_id: prodId, name: prod.name, barcode: prod.barcode, sku: prod.sku, quantity: qty, unit_cost: unitCost });
      }

      totalValue = round2(totalValue);
      db.prepare('UPDATE stock_batches SET total_value = ? WHERE id = ?').run(totalValue, batchId);

      if (createFinancial && totalValue > 0) {
        const finStatus = b.financial_status === 'pago' ? 'pago' : 'pendente';
        const openReg = getOpenCashRegister();
        const payMethod = b.payment_method || 'pix';
        db.prepare(`
          INSERT INTO financial_entries (type, category, description, amount, payment_method, status, due_date, paid_at, cash_register_id, supplier_id, stock_batch_id, user_id, notes)
          VALUES ('saida', 'Fornecedores', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          `Entrada ${code}${docRef ? ' - NF ' + docRef : ''}`,
          totalValue, payMethod, finStatus,
          b.due_date || todayIso(),
          finStatus === 'pago' ? nowLocalSql() : null,
          finStatus === 'pago' ? (openReg ? openReg.id : null) : null,
          supplierId, batchId, user.id, notes
        );
        if (finStatus === 'pago' && openReg && payMethod === 'dinheiro') {
          db.prepare('UPDATE cash_registers SET expected_cash = expected_cash - ? WHERE id = ?').run(totalValue, openReg.id);
        }
      }

      return {
        batch: db.prepare('SELECT * FROM stock_batches WHERE id = ?').get(batchId),
        items: processedItems
      };
    });

    return sendJson(res, 201, result);
  }

  // --- FINANCEIRO (ENTRADAS E SAÍDAS) ---
  if (method === 'GET' && pathname === '/api/finance') {
    const { startTs, endTs } = getDateRange(params, 30);
    const type = params.get('type') || '';
    const status = params.get('status') || '';
    const q = String(params.get('q') || '').trim();
    const allDates = params.get('all_dates') === '1';

    let sql = `
      SELECT f.*, u.name AS user_name, c.name AS customer_name, s.name AS supplier_name
      FROM financial_entries f
      JOIN users u ON u.id = f.user_id
      LEFT JOIN customers c ON c.id = f.customer_id
      LEFT JOIN suppliers s ON s.id = f.supplier_id
      WHERE 1=1
    `;
    const args = [];
    if (!allDates) { sql += ' AND f.created_at BETWEEN ? AND ?'; args.push(startTs, endTs); }
    if (type) { sql += ' AND f.type = ?'; args.push(type); }
    if (status) { sql += ' AND f.status = ?'; args.push(status); }
    if (q) {
      sql += ' AND (f.description LIKE ? OR f.category LIKE ? OR f.notes LIKE ?)';
      const like = `%${q}%`;
      args.push(like, like, like);
    }
    sql += ' ORDER BY f.id DESC LIMIT 400';
    const rows = db.prepare(sql).all(...args);

    let totalIn = 0, totalOut = 0, pendingIn = 0, pendingOut = 0;
    for (const r of rows) {
      if (r.type === 'entrada' || r.type === 'suprimento') {
        if (r.status === 'pago') totalIn += r.amount; else pendingIn += r.amount;
      } else {
        if (r.status === 'pago') totalOut += r.amount; else pendingOut += r.amount;
      }
    }

    return sendJson(res, 200, {
      entries: rows,
      summary: {
        total_in: round2(totalIn),
        total_out: round2(totalOut),
        balance: round2(totalIn - totalOut),
        pending_in: round2(pendingIn),
        pending_out: round2(pendingOut)
      }
    });
  }

  if (method === 'POST' && pathname === '/api/finance') {
    const b = await parseBody(req);
    const type = b.type;
    if (!['entrada', 'saida'].includes(type)) throw new HttpError(400, 'Tipo inválido (entrada ou saida).');
    const desc = String(b.description || '').trim();
    const amount = round2(b.amount);
    if (!desc) throw new HttpError(400, 'Informe a descrição.');
    if (amount <= 0) throw new HttpError(400, 'Informe um valor maior que zero.');
    const status = b.status === 'pendente' ? 'pendente' : 'pago';
    const payMethod = b.payment_method || 'dinheiro';
    const attachCash = !!b.attach_cash;

    const row = runTx(() => {
      const openReg = (status === 'pago' && attachCash) ? getOpenCashRegister() : null;
      const r = db.prepare(`
        INSERT INTO financial_entries (type, category, description, amount, payment_method, status, due_date, paid_at, cash_register_id, customer_id, supplier_id, user_id, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        type, String(b.category || 'Geral').trim(), desc, amount, payMethod, status,
        b.due_date || todayIso(),
        status === 'pago' ? nowLocalSql() : null,
        openReg ? openReg.id : null,
        b.customer_id ? Number(b.customer_id) : null,
        b.supplier_id ? Number(b.supplier_id) : null,
        user.id, String(b.notes || '').trim()
      );
      if (openReg && payMethod === 'dinheiro') {
        const delta = type === 'entrada' ? amount : -amount;
        db.prepare('UPDATE cash_registers SET expected_cash = expected_cash + ? WHERE id = ?').run(delta, openReg.id);
      }
      return db.prepare('SELECT * FROM financial_entries WHERE id = ?').get(Number(r.lastInsertRowid));
    });
    return sendJson(res, 201, row);
  }

  const finPayMatch = pathname.match(/^\/api\/finance\/(\d+)\/settle$/);
  if (finPayMatch && method === 'POST') {
    const id = Number(finPayMatch[1]);
    const b = await parseBody(req);
    const updated = runTx(() => {
      const f = db.prepare('SELECT * FROM financial_entries WHERE id = ?').get(id);
      if (!f) throw new HttpError(404, 'Lançamento não encontrado.');
      if (f.status === 'pago') return f;
      const payMethod = b.payment_method || f.payment_method || 'pix';
      const openReg = b.attach_cash ? getOpenCashRegister() : null;
      db.prepare('UPDATE financial_entries SET status = \'pago\', paid_at = ?, payment_method = ?, cash_register_id = COALESCE(?, cash_register_id) WHERE id = ?')
        .run(nowLocalSql(), payMethod, openReg ? openReg.id : null, id);
      if (openReg && payMethod === 'dinheiro') {
        const delta = (f.type === 'entrada' || f.type === 'suprimento') ? f.amount : -f.amount;
        db.prepare('UPDATE cash_registers SET expected_cash = expected_cash + ? WHERE id = ?').run(delta, openReg.id);
      }
      return db.prepare('SELECT * FROM financial_entries WHERE id = ?').get(id);
    });
    return sendJson(res, 200, updated);
  }

  const finMatch = pathname.match(/^\/api\/finance\/(\d+)$/);
  if (finMatch && method === 'DELETE') {
    requireAdmin(req);
    const f = db.prepare('SELECT * FROM financial_entries WHERE id = ?').get(Number(finMatch[1]));
    if (!f) throw new HttpError(404, 'Lançamento não encontrado.');
    if (f.sale_id) throw new HttpError(400, 'Lançamentos vinculados a vendas só podem ser alterados cancelando a venda.');
    db.prepare('DELETE FROM financial_entries WHERE id = ?').run(f.id);
    return sendJson(res, 200, { ok: true });
  }

  // --- RELATÓRIOS ---
  if (method === 'GET' && pathname === '/api/reports') {
    const { start, end, startTs, endTs } = getDateRange(params, 30);

    const salesSummary = db.prepare(`
      SELECT
        COUNT(*) AS sales_count,
        COALESCE(SUM(subtotal), 0) AS gross_revenue,
        COALESCE(SUM(discount), 0) AS total_discounts,
        COALESCE(SUM(surcharge), 0) AS total_surcharges,
        COALESCE(SUM(total), 0) AS net_revenue,
        COALESCE(SUM(total_cost), 0) AS total_cost
      FROM sales
      WHERE status = 'concluida' AND created_at BETWEEN ? AND ?
    `).get(startTs, endTs);

    const cancelledCount = db.prepare(`
      SELECT COUNT(*) AS count, COALESCE(SUM(total), 0) AS total
      FROM sales WHERE status = 'cancelada' AND created_at BETWEEN ? AND ?
    `).get(startTs, endTs);

    const netRevenue = round2(salesSummary.net_revenue);
    const totalCost = round2(salesSummary.total_cost);
    const grossProfit = round2(netRevenue - totalCost);
    const marginPct = netRevenue > 0 ? round2((grossProfit / netRevenue) * 100) : 0;

    const byMethod = db.prepare(`
      SELECT sp.method, COUNT(*) AS count, COALESCE(SUM(sp.amount), 0) AS total
      FROM sale_payments sp
      JOIN sales s ON s.id = sp.sale_id
      WHERE s.status = 'concluida' AND s.created_at BETWEEN ? AND ?
      GROUP BY sp.method ORDER BY total DESC
    `).all(startTs, endTs).map(r => ({ ...r, total: round2(r.total) }));

    const byOperator = db.prepare(`
      SELECT u.name, COUNT(s.id) AS count, COALESCE(SUM(s.total), 0) AS total, COALESCE(SUM(s.total - s.total_cost), 0) AS profit
      FROM sales s
      JOIN users u ON u.id = s.user_id
      WHERE s.status = 'concluida' AND s.created_at BETWEEN ? AND ?
      GROUP BY u.id, u.name ORDER BY total DESC
    `).all(startTs, endTs).map(r => ({ ...r, total: round2(r.total), profit: round2(r.profit) }));

    const byProduct = db.prepare(`
      SELECT si.product_id, si.product_name, si.product_barcode, si.unit,
             SUM(si.quantity) AS qty,
             SUM(si.total) AS revenue,
             SUM(si.unit_cost * si.quantity) AS cost,
             SUM(si.total - (si.unit_cost * si.quantity)) AS profit
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      WHERE s.status = 'concluida' AND s.created_at BETWEEN ? AND ?
      GROUP BY si.product_id, si.product_name, si.product_barcode, si.unit
      ORDER BY revenue DESC
    `).all(startTs, endTs);

    // Curva ABC
    const totalProdRev = byProduct.reduce((acc, p) => acc + p.revenue, 0);
    let cumulative = 0;
    const abcProducts = byProduct.map(p => {
      const share = totalProdRev > 0 ? (p.revenue / totalProdRev) * 100 : 0;
      cumulative += share;
      const abc = cumulative <= 80 ? 'A' : cumulative <= 95 ? 'B' : 'C';
      return {
        ...p,
        qty: round3(p.qty),
        revenue: round2(p.revenue),
        cost: round2(p.cost),
        profit: round2(p.profit),
        share_pct: round2(share),
        abc
      };
    });

    const dailySeries = db.prepare(`
      SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count, COALESCE(SUM(total), 0) AS revenue, COALESCE(SUM(total - total_cost), 0) AS profit
      FROM sales
      WHERE status = 'concluida' AND created_at BETWEEN ? AND ?
      GROUP BY day ORDER BY day ASC
    `).all(startTs, endTs).map(r => ({ ...r, revenue: round2(r.revenue), profit: round2(r.profit) }));

    const stockValuation = db.prepare(`
      SELECT
        COUNT(*) AS sku_count,
        COALESCE(SUM(CASE WHEN stock > 0 THEN stock ELSE 0 END), 0) AS total_units,
        COALESCE(SUM(CASE WHEN stock > 0 THEN stock * cost_price ELSE 0 END), 0) AS cost_value,
        COALESCE(SUM(CASE WHEN stock > 0 THEN stock * sale_price ELSE 0 END), 0) AS sale_value,
        COALESCE(SUM(CASE WHEN stock <= min_stock THEN 1 ELSE 0 END), 0) AS low_count,
        COALESCE(SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END), 0) AS out_count
      FROM products WHERE active = 1
    `).get();

    const byCategory = db.prepare(`
      SELECT COALESCE(c.name, 'Sem categoria') AS category,
             SUM(si.total) AS revenue, SUM(si.quantity) AS qty
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      LEFT JOIN products p ON p.id = si.product_id
      LEFT JOIN categories c ON c.id = p.category_id
      WHERE s.status = 'concluida' AND s.created_at BETWEEN ? AND ?
      GROUP BY category ORDER BY revenue DESC
    `).all(startTs, endTs).map(r => ({ ...r, revenue: round2(r.revenue), qty: round3(r.qty) }));

    const finTotals = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN type IN ('entrada','suprimento') AND status='pago' THEN amount ELSE 0 END), 0) AS total_in,
        COALESCE(SUM(CASE WHEN type IN ('saida','sangria') AND status='pago' THEN amount ELSE 0 END), 0) AS total_out
      FROM financial_entries WHERE created_at BETWEEN ? AND ?
    `).get(startTs, endTs);

    return sendJson(res, 200, {
      period: { start, end },
      sales: {
        sales_count: salesSummary.sales_count,
        gross_revenue: round2(salesSummary.gross_revenue),
        total_discounts: round2(salesSummary.total_discounts),
        total_surcharges: round2(salesSummary.total_surcharges),
        net_revenue: netRevenue,
        total_cost: totalCost,
        gross_profit: grossProfit,
        margin_pct: marginPct,
        ticket_avg: salesSummary.sales_count > 0 ? round2(netRevenue / salesSummary.sales_count) : 0,
        cancelled_count: cancelledCount.count,
        cancelled_total: round2(cancelledCount.total)
      },
      by_method: byMethod,
      by_operator: byOperator,
      by_category: byCategory,
      abc_products: abcProducts,
      daily_series: dailySeries,
      stock_valuation: {
        sku_count: stockValuation.sku_count,
        total_units: round3(stockValuation.total_units),
        cost_value: round2(stockValuation.cost_value),
        sale_value: round2(stockValuation.sale_value),
        potential_profit: round2(stockValuation.sale_value - stockValuation.cost_value),
        low_count: stockValuation.low_count,
        out_count: stockValuation.out_count
      },
      cashflow: {
        total_in: round2(finTotals.total_in),
        total_out: round2(finTotals.total_out),
        net: round2(finTotals.total_in - finTotals.total_out)
      }
    });
  }

  // --- CONFIGURAÇÕES ---
  if (method === 'GET' && pathname === '/api/settings') {
    return sendJson(res, 200, getAllSettings());
  }
  if (method === 'PUT' && pathname === '/api/settings') {
    const b = await parseBody(req);
    const allowed = [
      'store_name', 'store_legal_name', 'store_cnpj', 'store_ie', 'store_phone',
      'store_address', 'receipt_footer', 'receipt_width', 'pix_key', 'pix_name',
      'allow_negative_stock', 'require_open_cash', 'theme'
    ];
    for (const k of allowed) {
      if (b[k] !== undefined) {
        if (k !== 'theme' && user.role !== 'admin') {
          throw new HttpError(403, 'Apenas administradores podem alterar configurações da loja.');
        }
        setSetting(k, b[k]);
      }
    }
    return sendJson(res, 200, getAllSettings());
  }

  // --- USUÁRIOS ---
  if (method === 'GET' && pathname === '/api/users') {
    requireAdmin(req);
    return sendJson(res, 200, db.prepare('SELECT id, name, username, role, active, created_at FROM users ORDER BY id ASC').all());
  }
  if (method === 'POST' && pathname === '/api/users') {
    requireAdmin(req);
    const b = await parseBody(req);
    const name = String(b.name || '').trim();
    const username = String(b.username || '').trim().toLowerCase();
    const password = String(b.password || '');
    if (!name || !username || password.length < 4) {
      throw new HttpError(400, 'Informe nome, usuário e senha (mínimo 4 caracteres).');
    }
    const role = b.role === 'admin' ? 'admin' : 'operador';
    const r = db.prepare('INSERT INTO users (name, username, password_hash, pin, role) VALUES (?, ?, ?, ?, ?)').run(
      name, username, hashPassword(password), b.pin ? String(b.pin).trim() : null, role
    );
    return sendJson(res, 201, db.prepare('SELECT id, name, username, role, active, created_at FROM users WHERE id = ?').get(Number(r.lastInsertRowid)));
  }
  const userMatch = pathname.match(/^\/api\/users\/(\d+)$/);
  if (userMatch) {
    requireAdmin(req);
    const id = Number(userMatch[1]);
    if (method === 'PUT') {
      const b = await parseBody(req);
      const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      if (!existing) throw new HttpError(404, 'Usuário não encontrado.');
      const newHash = b.password && String(b.password).length >= 4 ? hashPassword(b.password) : existing.password_hash;
      const role = b.role === 'admin' ? 'admin' : 'operador';
      db.prepare('UPDATE users SET name=?, role=?, active=?, password_hash=?, pin=? WHERE id=?').run(
        String(b.name || existing.name).trim(),
        role,
        b.active === 0 ? 0 : 1,
        newHash,
        b.pin !== undefined ? (String(b.pin).trim() || null) : existing.pin,
        id
      );
      return sendJson(res, 200, db.prepare('SELECT id, name, username, role, active, created_at FROM users WHERE id = ?').get(id));
    }
  }

  // --- REDE / ACESSO PELO CELULAR ---
  if (method === 'GET' && pathname === '/api/system/network-info') {
    const ips = getLanIpv4s();
    const httpsEnabled = hasHttpsCert();
    return sendJson(res, 200, {
      ips,
      http_port: PORT,
      https_port: HTTPS_PORT,
      https_enabled: httpsEnabled,
      http_urls: ips.map(ip => `http://${ip}:${PORT}`),
      https_urls: httpsEnabled ? ips.map(ip => `https://${ip}:${HTTPS_PORT}`) : []
    });
  }

  // --- BACKUP ---
  if (method === 'GET' && pathname === '/api/backup/json') {
    requireAdmin(req);
    const tables = ['settings', 'categories', 'suppliers', 'customers', 'products', 'cash_registers', 'sales', 'sale_items', 'sale_payments', 'stock_batches', 'stock_movements', 'financial_entries', 'customer_installments'];
    const dump = { exported_at: nowLocalSql(), version: '1.0.0', data: {} };
    for (const t of tables) {
      dump.data[t] = db.prepare(`SELECT * FROM ${t}`).all();
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="backup-velopdv-${todayIso()}.json"`
    });
    res.end(JSON.stringify(dump, null, 2));
    return;
  }

  if (method === 'GET' && pathname === '/api/backup/sqlite') {
    requireAdmin(req);
    const tmpCopy = path.join(path.dirname(DB_PATH), `backup-${Date.now()}.db`);
    db.exec(`VACUUM INTO '${tmpCopy.replace(/'/g, "''")}'`);
    const stat = fs.statSync(tmpCopy);
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': stat.size,
      'Content-Disposition': `attachment; filename="velopdv-${todayIso()}.db"`
    });
    const stream = fs.createReadStream(tmpCopy);
    stream.on('close', () => { try { fs.unlinkSync(tmpCopy); } catch {} });
    stream.pipe(res);
    return;
  }

  if (method === 'POST' && pathname === '/api/backup/restore') {
    requireAdmin(req);
    const b = await parseBody(req, 50 * 1024 * 1024);
    if (!b || !b.data || typeof b.data !== 'object') {
      throw new HttpError(400, 'Arquivo de backup JSON inválido.');
    }
    const tablesOrder = ['settings', 'categories', 'suppliers', 'customers', 'products', 'cash_registers', 'sales', 'sale_items', 'sale_payments', 'stock_batches', 'stock_movements', 'financial_entries', 'customer_installments'];
    runTx(() => {
      db.exec('PRAGMA foreign_keys = OFF;');
      for (const t of [...tablesOrder].reverse()) {
        if (Array.isArray(b.data[t])) db.prepare(`DELETE FROM ${t}`).run();
      }
      for (const t of tablesOrder) {
        const rows = b.data[t];
        if (!Array.isArray(rows) || !rows.length) continue;
        const cols = Object.keys(rows[0]);
        const placeholders = cols.map(() => '?').join(',');
        const stmt = db.prepare(`INSERT INTO ${t} (${cols.join(',')}) VALUES (${placeholders})`);
        for (const r of rows) {
          stmt.run(...cols.map(c => r[c] === undefined ? null : r[c]));
        }
      }
      db.exec('PRAGMA foreign_keys = ON;');
    });
    return sendJson(res, 200, { ok: true, message: 'Backup restaurado com sucesso.' });
  }

  throw new HttpError(404, `Rota não encontrada: ${method} ${pathname}`);
}

async function requestHandler(req, res) {
  try {
    const proto = req.socket && req.socket.encrypted ? 'https' : 'http';
    const url = new URL(req.url, `${proto}://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      serveStatic(req, res, url.pathname);
    }
  } catch (err) {
    const status = err.status || (err.message && err.message.includes('UNIQUE') ? 409 : 500);
    let msg = err.message || 'Erro interno do servidor.';
    if (msg.includes('UNIQUE constraint failed: products.barcode')) msg = 'Já existe um produto cadastrado com este código de barras.';
    if (msg.includes('UNIQUE constraint failed: products.sku')) msg = 'Já existe um produto cadastrado com este SKU.';
    if (msg.includes('UNIQUE constraint failed: users.username')) msg = 'Este nome de usuário já está em uso.';
    if (msg.includes('UNIQUE constraint failed: categories.name')) msg = 'Já existe uma categoria com este nome.';
    if (status >= 500) console.error('[API ERROR]', err);
    sendJson(res, status, { error: msg });
  }
}

const server = http.createServer(requestHandler);

server.listen(PORT, HOST, () => {
  const ips = getLanIpv4s();
  console.log(`\n  VeloPDV ativo em http://localhost:${PORT}`);
  if (ips.length) {
    console.log(`  Acesso na rede Wi-Fi (HTTP):  http://${ips[0]}:${PORT}`);
  }
  console.log(`  Banco SQLite: ${DB_PATH}`);
  console.log(`  Login padrao: admin / admin123  (ou operador: caixa / 1234)`);
  if (!hasHttpsCert()) {
    console.log(`  Dica camera celular: execute ativar-https-celular.bat para liberar HTTPS (${HTTPS_PORT}).\n`);
  }
});

if (hasHttpsCert()) {
  try {
    const tlsOptions = {
      key: fs.readFileSync(CERT_KEY_PATH),
      cert: fs.readFileSync(CERT_FILE_PATH)
    };
    const httpsServer = https.createServer(tlsOptions, requestHandler);
    httpsServer.listen(HTTPS_PORT, HOST, () => {
      const ips = getLanIpv4s();
      console.log(`  HTTPS ativo (camera celular): https://localhost:${HTTPS_PORT}`);
      for (const ip of ips.slice(0, 2)) {
        console.log(`  Abra no celular (Wi-Fi):      https://${ip}:${HTTPS_PORT}`);
      }
      console.log('');
    });
  } catch (err) {
    console.error('  [HTTPS] Falha ao iniciar servidor HTTPS:', err.message);
  }
}
