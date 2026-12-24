'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'pdv.db');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function calcEan13CheckDigit(body12) {
  const digits = String(body12).replace(/\D/g, '').padStart(12, '0').slice(0, 12);
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(digits[i]) * (i % 2 === 0 ? 1 : 3);
  }
  return String((10 - (sum % 10)) % 10);
}

function generateEan13(seedNumber) {
  const base = '789' + String(seedNumber).padStart(9, '0').slice(-9);
  return base + calcEan13CheckDigit(base);
}

function runTx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      pin TEXT,
      role TEXT NOT NULL DEFAULT 'operador' CHECK(role IN ('admin', 'operador')),
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      color TEXT NOT NULL DEFAULT '#2563eb',
      description TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      trade_name TEXT DEFAULT '',
      cnpj TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      contact_name TEXT DEFAULT '',
      address TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      cpf_cnpj TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      address TEXT DEFAULT '',
      credit_limit REAL NOT NULL DEFAULT 0,
      balance_due REAL NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sku TEXT UNIQUE,
      barcode TEXT UNIQUE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      category_id INTEGER,
      supplier_id INTEGER,
      unit TEXT NOT NULL DEFAULT 'UN',
      cost_price REAL NOT NULL DEFAULT 0,
      sale_price REAL NOT NULL DEFAULT 0,
      promo_price REAL,
      stock REAL NOT NULL DEFAULT 0,
      min_stock REAL NOT NULL DEFAULT 0,
      location TEXT DEFAULT '',
      ncm TEXT DEFAULT '',
      color TEXT DEFAULT '#2563eb',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS cash_registers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'aberto' CHECK(status IN ('aberto', 'fechado')),
      opened_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      closed_at TEXT,
      opening_amount REAL NOT NULL DEFAULT 0,
      expected_cash REAL NOT NULL DEFAULT 0,
      counted_cash REAL,
      difference REAL,
      notes TEXT DEFAULT '',
      closing_notes TEXT DEFAULT '',
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      cash_register_id INTEGER,
      user_id INTEGER NOT NULL,
      customer_id INTEGER,
      customer_doc TEXT DEFAULT '',
      subtotal REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      surcharge REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      change_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'concluida' CHECK(status IN ('concluida', 'cancelada')),
      cancel_reason TEXT DEFAULT '',
      cancelled_at TEXT,
      cancelled_by INTEGER,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (cash_register_id) REFERENCES cash_registers(id) ON DELETE SET NULL,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
      FOREIGN KEY (cancelled_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL,
      product_id INTEGER,
      product_name TEXT NOT NULL,
      product_barcode TEXT DEFAULT '',
      product_sku TEXT DEFAULT '',
      unit TEXT NOT NULL DEFAULT 'UN',
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      discount REAL NOT NULL DEFAULT 0,
      total REAL NOT NULL,
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS sale_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL,
      method TEXT NOT NULL CHECK(method IN ('dinheiro', 'pix', 'debito', 'credito', 'crediario')),
      amount REAL NOT NULL,
      installments INTEGER NOT NULL DEFAULT 1,
      received REAL,
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stock_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL CHECK(type IN ('entrada', 'saida', 'ajuste')),
      reason TEXT NOT NULL DEFAULT '',
      document_ref TEXT DEFAULT '',
      supplier_id INTEGER,
      user_id INTEGER NOT NULL,
      total_value REAL NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER,
      product_id INTEGER NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('entrada', 'saida', 'ajuste', 'venda', 'cancelamento')),
      quantity REAL NOT NULL,
      previous_stock REAL NOT NULL,
      new_stock REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      reason TEXT DEFAULT '',
      document_ref TEXT DEFAULT '',
      supplier_id INTEGER,
      sale_id INTEGER,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (batch_id) REFERENCES stock_batches(id) ON DELETE SET NULL,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL,
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE SET NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS financial_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL CHECK(type IN ('entrada', 'saida', 'sangria', 'suprimento')),
      category TEXT NOT NULL DEFAULT 'Geral',
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_method TEXT DEFAULT 'dinheiro',
      status TEXT NOT NULL DEFAULT 'pago' CHECK(status IN ('pago', 'pendente')),
      due_date TEXT,
      paid_at TEXT,
      cash_register_id INTEGER,
      sale_id INTEGER,
      customer_id INTEGER,
      supplier_id INTEGER,
      stock_batch_id INTEGER,
      user_id INTEGER NOT NULL,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (cash_register_id) REFERENCES cash_registers(id) ON DELETE SET NULL,
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE SET NULL,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL,
      FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE SET NULL,
      FOREIGN KEY (stock_batch_id) REFERENCES stock_batches(id) ON DELETE SET NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS suspended_sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL,
      user_id INTEGER NOT NULL,
      customer_id INTEGER,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS customer_installments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL,
      customer_id INTEGER NOT NULL,
      installment_number INTEGER NOT NULL,
      total_installments INTEGER NOT NULL,
      plan_type TEXT NOT NULL DEFAULT 'single' CHECK(plan_type IN ('single', 'parcelado')),
      amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pendente' CHECK(status IN ('pendente', 'parcial', 'pago', 'cancelado')),
      paid_at TEXT,
      payment_method TEXT,
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
      FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
    CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
    CREATE INDEX IF NOT EXISTS idx_sales_created ON sales(created_at);
    CREATE INDEX IF NOT EXISTS idx_stock_mov_product ON stock_movements(product_id);
    CREATE INDEX IF NOT EXISTS idx_stock_mov_created ON stock_movements(created_at);
    CREATE INDEX IF NOT EXISTS idx_fin_created ON financial_entries(created_at);
    CREATE INDEX IF NOT EXISTS idx_fin_status ON financial_entries(status);
    CREATE INDEX IF NOT EXISTS idx_inst_customer ON customer_installments(customer_id);
    CREATE INDEX IF NOT EXISTS idx_inst_due_status ON customer_installments(due_date, status);
  `);
}

function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, String(value ?? ''));
}

function getAllSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const obj = {};
  for (const r of rows) obj[r.key] = r.value;
  return obj;
}

function seedIfEmpty() {
  const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  if (userCount > 0) return;

  runTx(() => {
    // Configurações padrão
    const defaultSettings = {
      store_name: 'Mercado & Loja Exemplo',
      store_legal_name: 'Exemplo Comercio Varejista Ltda',
      store_cnpj: '12.345.678/0001-90',
      store_ie: '123.456.789.000',
      store_phone: '(11) 99999-0000',
      store_address: 'Av. Paulista, 1000 - Bela Vista, São Paulo - SP',
      receipt_footer: 'Obrigado pela preferência! Volte sempre.\nDocumento sem valor fiscal.',
      receipt_width: '80mm',
      pix_key: '12.345.678/0001-90',
      pix_name: 'MERCADO EXEMPLO',
      allow_negative_stock: '1',
      require_open_cash: '1',
      theme: 'light',
      barcode_counter: '100025'
    };
    for (const [k, v] of Object.entries(defaultSettings)) {
      setSetting(k, v);
    }

    // Usuários padrão
    const insertUser = db.prepare(`
      INSERT INTO users (name, username, password_hash, pin, role)
      VALUES (?, ?, ?, ?, ?)
    `);
    const adminRes = insertUser.run('Administrador', 'admin', hashPassword('admin123'), '1234', 'admin');
    const opRes = insertUser.run('Maria Caixa', 'caixa', hashPassword('1234'), '0000', 'operador');
    const adminId = Number(adminRes.lastInsertRowid);
    const opId = Number(opRes.lastInsertRowid);

    // Categorias
    const catStmt = db.prepare('INSERT INTO categories (name, color, description) VALUES (?, ?, ?)');
    const cats = [
      ['Bebidas', '#0284c7', 'Refrigerantes, águas, sucos e energéticos'],
      ['Mercearia', '#d97706', 'Alimentos secos, grãos, massas e condimentos'],
      ['Padaria & Lanches', '#ea580c', 'Pães, bolos, biscoitos e salgadinhos'],
      ['Higiene & Limpeza', '#0d9488', 'Produtos de limpeza e cuidados pessoais'],
      ['Laticínios & Frios', '#7c3aed', 'Leite, queijos, iogurtes e embutidos'],
      ['Utilidades & Bazar', '#475569', 'Pilhas, velas, descartáveis e diversos']
    ];
    const catIds = cats.map(c => Number(catStmt.run(...c).lastInsertRowid));

    // Fornecedores
    const supStmt = db.prepare(`
      INSERT INTO suppliers (name, trade_name, cnpj, phone, email, contact_name, address)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const sup1 = Number(supStmt.run('Distribuidora Brasil Bebidas S.A.', 'Brasil Bebidas', '22.333.444/0001-55', '(11) 3333-1100', 'vendas@brasilbebidas.com.br', 'Carlos Mendes', 'Rod. Anhanguera, Km 18 - SP').lastInsertRowid);
    const sup2 = Number(supStmt.run('Atacadão Central Alimentos Ltda', 'Central Alimentos', '33.444.555/0001-66', '(11) 3333-2200', 'comercial@centralalimentos.com.br', 'Fernanda Lima', 'Rua do Comércio, 450 - SP').lastInsertRowid);
    const sup3 = Number(supStmt.run('HigiClean Distribuidora Ltda', 'HigiClean', '44.555.666/0001-77', '(11) 3333-3300', 'pedidos@higiclean.com.br', 'Roberto Souza', 'Av. Industrial, 890 - SP').lastInsertRowid);

    // Clientes
    const cliStmt = db.prepare(`
      INSERT INTO customers (name, cpf_cnpj, phone, email, address, credit_limit, balance_due, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const cli1 = Number(cliStmt.run('João Pedro Almeida', '123.456.789-01', '(11) 98888-1122', 'joao.almeida@email.com', 'Rua das Flores, 120', 500, 48.90, 'Cliente mensal').lastInsertRowid);
    const cli2 = Number(cliStmt.run('Ana Carolina Santos', '987.654.321-02', '(11) 97777-3344', 'ana.santos@email.com', 'Av. Brasil, 455 - Ap 32', 800, 0, '').lastInsertRowid);
    const cli3 = Number(cliStmt.run('Padaria Sol Nascente ME', '55.666.777/0001-88', '(11) 96666-5566', 'compras@solnascente.com.br', 'Rua Vergueiro, 800', 2500, 0, 'Compra em volume').lastInsertRowid);

    // Produtos com EAN-13 válidos
    const prodStmt = db.prepare(`
      INSERT INTO products (sku, barcode, name, description, category_id, supplier_id, unit, cost_price, sale_price, promo_price, stock, min_stock, location, ncm, color)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const seedProducts = [
      ['BEB-001', generateEan13(100001), 'Refrigerante Cola 2L', 'Garrafa PET 2 litros', catIds[0], sup1, 'UN', 6.40, 10.90, 9.90, 42, 12, 'A1', '22021000', '#0284c7'],
      ['BEB-002', generateEan13(100002), 'Água Mineral Sem Gás 500ml', 'Garrafa 500ml', catIds[0], sup1, 'UN', 0.95, 2.50, null, 96, 24, 'A1', '22011000', '#0284c7'],
      ['BEB-003', generateEan13(100003), 'Suco Natural Laranja 1L', 'Embalagem tetra pak', catIds[0], sup1, 'UN', 5.80, 9.90, null, 8, 12, 'A2', '20091200', '#0284c7'],
      ['BEB-004', generateEan13(100004), 'Energético 473ml', 'Lata 473ml sabor tradicional', catIds[0], sup1, 'UN', 5.20, 9.50, null, 28, 10, 'A2', '22029900', '#0284c7'],
      ['MER-001', generateEan13(100005), 'Arroz Branco Tipo 1 - 5kg', 'Pacote 5kg grãos longos', catIds[1], sup2, 'PCT', 21.50, 29.90, 27.90, 24, 8, 'B1', '10063021', '#d97706'],
      ['MER-002', generateEan13(100006), 'Feijão Carioca 1kg', 'Pacote 1kg selecionado', catIds[1], sup2, 'PCT', 5.60, 8.90, null, 35, 10, 'B1', '07133399', '#d97706'],
      ['MER-003', generateEan13(100007), 'Café Torrado e Moído 500g', 'Embalagem a vácuo', catIds[1], sup2, 'PCT', 14.20, 22.90, null, 6, 10, 'B2', '09012100', '#d97706'],
      ['MER-004', generateEan13(100008), 'Açúcar Refinado 1kg', 'Pacote 1kg', catIds[1], sup2, 'PCT', 3.10, 5.20, null, 30, 10, 'B2', '17019900', '#d97706'],
      ['MER-005', generateEan13(100009), 'Óleo de Soja 900ml', 'Garrafa PET 900ml', catIds[1], sup2, 'UN', 4.90, 7.80, null, 0, 12, 'B3', '15079011', '#d97706'],
      ['MER-006', generateEan13(100010), 'Macarrão Espaguete 500g', 'Sêmola pacote 500g', catIds[1], sup2, 'PCT', 2.40, 4.90, null, 45, 12, 'B3', '19021900', '#d97706'],
      ['PAD-001', generateEan13(100011), 'Pão Francês (KG)', 'Assado na hora', catIds[2], sup2, 'KG', 8.00, 17.90, null, 18.5, 5, 'C1', '19059090', '#ea580c'],
      ['PAD-002', generateEan13(100012), 'Biscoito Recheado Chocolate 130g', 'Pacote 130g', catIds[2], sup2, 'UN', 1.85, 3.50, null, 52, 15, 'C2', '19053100', '#ea580c'],
      ['PAD-003', generateEan13(100013), 'Salgadinho Milho Queijo 90g', 'Pacote 90g', catIds[2], sup2, 'UN', 3.20, 6.50, null, 20, 10, 'C2', '19059090', '#ea580c'],
      ['HIG-001', generateEan13(100014), 'Detergente Líquido Neutro 500ml', 'Frasco 500ml', catIds[3], sup3, 'UN', 1.70, 3.20, null, 60, 15, 'D1', '34025000', '#0d9488'],
      ['HIG-002', generateEan13(100015), 'Sabão em Pó 1,6kg', 'Caixa 1,6kg', catIds[3], sup3, 'CX', 12.80, 19.90, null, 5, 8, 'D1', '34025000', '#0d9488'],
      ['HIG-003', generateEan13(100016), 'Papel Higiênico Folha Dupla 12un', 'Fardo com 12 rolos', catIds[3], sup3, 'PCT', 14.50, 23.90, 21.90, 18, 6, 'D2', '48181000', '#0d9488'],
      ['LAT-001', generateEan13(100017), 'Leite Integral UHT 1L', 'Caixa 1 litro', catIds[4], sup2, 'UN', 3.80, 5.99, null, 48, 12, 'E1', '04012010', '#7c3aed'],
      ['LAT-002', generateEan13(100018), 'Queijo Mussarela Fatiado (KG)', 'Bandeja ou pesagem na hora', catIds[4], sup2, 'KG', 32.00, 54.90, null, 7.2, 3, 'E1', '04069090', '#7c3aed'],
      ['LAT-003', generateEan13(100019), 'Iogurte Morango 170g', 'Copo individual 170g', catIds[4], sup2, 'UN', 1.90, 3.80, null, 24, 10, 'E2', '04032000', '#7c3aed'],
      ['UTI-001', generateEan13(100020), 'Pilha Alcalina AA c/ 4un', 'Cartela com 4 unidades', catIds[5], sup3, 'PCT', 7.90, 15.90, null, 14, 5, 'F1', '85061010', '#475569']
    ];
    const prodIds = [];
    for (const p of seedProducts) {
      prodIds.push(Number(prodStmt.run(...p).lastInsertRowid));
    }

    // Lote inicial de estoque + histórico
    const batchRes = db.prepare(`
      INSERT INTO stock_batches (code, type, reason, document_ref, supplier_id, user_id, total_value, notes)
      VALUES ('ENT-0001', 'entrada', 'Estoque Inicial', 'INV-INICIAL', ?, ?, 0, 'Carga inicial do sistema')
    `).run(sup2, adminId);
    const batchId = Number(batchRes.lastInsertRowid);
    const movStmt = db.prepare(`
      INSERT INTO stock_movements (batch_id, product_id, type, quantity, previous_stock, new_stock, unit_cost, reason, document_ref, supplier_id, user_id)
      VALUES (?, ?, 'entrada', ?, 0, ?, ?, 'Estoque Inicial', 'INV-INICIAL', ?, ?)
    `);
    let initialTotal = 0;
    for (let i = 0; i < seedProducts.length; i++) {
      const p = seedProducts[i];
      if (p[10] > 0) {
        movStmt.run(batchId, prodIds[i], p[10], p[10], p[7], p[5], adminId);
        initialTotal += p[10] * p[7];
      }
    }
    db.prepare('UPDATE stock_batches SET total_value = ? WHERE id = ?').run(initialTotal, batchId);

    // Caixa aberto para demonstração
    const regRes = db.prepare(`
      INSERT INTO cash_registers (user_id, status, opening_amount, expected_cash, notes)
      VALUES (?, 'aberto', 200.00, 200.00, 'Fundo de troco inicial')
    `).run(adminId);
    const regId = Number(regRes.lastInsertRowid);

    // Vendas de demonstração nos últimos 6 dias + hoje
    const saleStmt = db.prepare(`
      INSERT INTO sales (code, cash_register_id, user_id, customer_id, subtotal, discount, surcharge, total, total_cost, change_amount, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'concluida', ?)
    `);
    const itemStmt = db.prepare(`
      INSERT INTO sale_items (sale_id, product_id, product_name, product_barcode, product_sku, unit, quantity, unit_price, unit_cost, discount, total)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `);
    const payStmt = db.prepare(`
      INSERT INTO sale_payments (sale_id, method, amount, installments, received)
      VALUES (?, ?, ?, ?, ?)
    `);
    const finStmt = db.prepare(`
      INSERT INTO financial_entries (type, category, description, amount, payment_method, status, paid_at, cash_register_id, sale_id, customer_id, user_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const demoSales = [
      { daysAgo: 6, time: '10:15:00', user: adminId, customer: cli2, method: 'pix', items: [[0, 2], [4, 1], [16, 4]] },
      { daysAgo: 5, time: '14:22:00', user: opId, customer: null, method: 'dinheiro', items: [[1, 6], [11, 3], [12, 2]] },
      { daysAgo: 4, time: '11:40:00', user: adminId, customer: cli3, method: 'credito', items: [[4, 4], [5, 6], [6, 3], [16, 12]] },
      { daysAgo: 3, time: '16:05:00', user: opId, customer: null, method: 'debito', items: [[0, 3], [3, 4], [15, 2], [13, 4]] },
      { daysAgo: 2, time: '09:30:00', user: adminId, customer: cli1, method: 'crediario', items: [[4, 1], [5, 1], [16, 1], [1, 1]], discount: 0.90 },
      { daysAgo: 1, time: '17:50:00', user: opId, customer: cli2, method: 'pix', items: [[17, 0.5], [10, 1.2], [2, 2], [18, 4]] },
      { daysAgo: 0, time: '09:12:00', user: adminId, customer: null, method: 'dinheiro', items: [[0, 1], [6, 1], [10, 0.8]] },
      { daysAgo: 0, time: '11:05:00', user: adminId, customer: cli2, method: 'pix', items: [[4, 2], [5, 2], [15, 1]] },
      { daysAgo: 0, time: '13:40:00', user: opId, customer: null, method: 'credito', items: [[17, 0.6], [3, 2], [19, 1], [11, 2]] }
    ];

    function pastDate(daysAgo, time) {
      const d = new Date();
      d.setDate(d.getDate() - daysAgo);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day} ${time}`;
    }

    let expectedCash = 200.00;
    demoSales.forEach((ds, idx) => {
      const ts = pastDate(ds.daysAgo, ds.time);
      let subtotal = 0;
      let totalCost = 0;
      const lines = ds.items.map(([pi, qty]) => {
        const p = seedProducts[pi];
        const lineTotal = Math.round(p[8] * qty * 100) / 100;
        subtotal += lineTotal;
        totalCost += p[7] * qty;
        return { pi, p, qty, lineTotal };
      });
      const discount = ds.discount || 0;
      const total = Math.round((subtotal - discount) * 100) / 100;
      const code = `VD-${String(idx + 1).padStart(5, '0')}`;
      const isToday = ds.daysAgo === 0;
      const saleId = Number(saleStmt.run(
        code, isToday ? regId : null, ds.user, ds.customer,
        Math.round(subtotal * 100) / 100, discount, total,
        Math.round(totalCost * 100) / 100, 0, ts
      ).lastInsertRowid);

      for (const l of lines) {
        itemStmt.run(saleId, prodIds[l.pi], l.p[2], l.p[1], l.p[0], l.p[6], l.qty, l.p[8], l.p[7], l.lineTotal);
      }
      payStmt.run(saleId, ds.method, total, ds.method === 'credito' ? 1 : 1, ds.method === 'dinheiro' ? total : null);

      if (ds.method !== 'crediario') {
        finStmt.run('entrada', 'Vendas PDV', `Venda ${code}`, total, ds.method, 'pago', ts, isToday ? regId : null, saleId, ds.customer, ds.user, ts);
        if (isToday && ds.method === 'dinheiro') {
          expectedCash += total;
        }
      } else if (ds.customer) {
        // Cria parcela exemplo para crediário (vencida há 2 dias para demonstrar notificação de atraso)
        const due = new Date();
        due.setDate(due.getDate() - 2);
        const dueIso = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
        db.prepare(`
          INSERT INTO customer_installments (sale_id, customer_id, installment_number, total_installments, plan_type, amount, paid_amount, due_date, status, notes, created_at)
          VALUES (?, ?, 1, 1, 'single', ?, 0, ?, 'pendente', 'Crediário demonstração', ?)
        `).run(saleId, ds.customer, total, dueIso, ts);
      }
    });

    // Despesas e contas exemplo
    finStmt.run('saida', 'Fornecedores', 'Pagamento NF 4412 - Brasil Bebidas', 680.00, 'pix', 'pago', pastDate(2, '15:00:00'), null, null, null, adminId, pastDate(2, '15:00:00'));
    finStmt.run('saida', 'Energia & Água', 'Conta de Energia Elétrica', 420.50, 'pix', 'pendente', null, null, null, null, adminId, pastDate(1, '09:00:00'));
    finStmt.run('saida', 'Aluguel', 'Aluguel do ponto comercial', 2200.00, 'pix', 'pendente', null, null, null, null, adminId, pastDate(0, '08:00:00'));
    finStmt.run('suprimento', 'Suprimento de Caixa', 'Reforço de troco em cédulas', 100.00, 'dinheiro', 'pago', pastDate(0, '08:15:00'), regId, null, null, adminId, pastDate(0, '08:15:00'));
    expectedCash += 100.00;

    db.prepare('UPDATE cash_registers SET expected_cash = ? WHERE id = ?').run(Math.round(expectedCash * 100) / 100, regId);
  });
}

initSchema();
seedIfEmpty();

module.exports = {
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
};
