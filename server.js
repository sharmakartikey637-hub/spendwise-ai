const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const TX_FILE = path.join(DATA_DIR, 'transactions.json');
const BUDGET_FILE = path.join(DATA_DIR, 'budgets.json');

function ensureData() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(TX_FILE)) fs.writeFileSync(TX_FILE, '[]');
  if (!fs.existsSync(BUDGET_FILE)) fs.writeFileSync(BUDGET_FILE, '[]');
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return []; }
}
function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(8).toString('hex');
}

function send(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => { raw += chunk; if (raw.length > 1e6) req.destroy(); });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function normalizeTx(input, existing) {
  const now = new Date().toISOString();
  const title = String(input.title || '').trim();
  const amount = Number(input.amount);
  const type = input.type === 'INCOME' ? 'INCOME' : 'EXPENSE';
  const category = String(input.category || 'Other').trim() || 'Other';
  const date = String(input.date || '').slice(0, 10);
  const merchant = String(input.merchant || '').trim();
  const notes = String(input.notes || '').trim();

  if (!title) return { error: 'Title is required' };
  if (!Number.isFinite(amount) || amount <= 0) return { error: 'Amount must be greater than 0' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Valid date is required' };

  return {
    value: {
      id: existing ? existing.id : uid(),
      title,
      amount: Math.round(amount * 100) / 100,
      type,
      category,
      date,
      merchant,
      notes,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now
    }
  };
}

function filterTransactions(items, query) {
  let out = items.slice();
  const { from, to, q, type, category, sort } = query;
  if (from) out = out.filter(t => t.date >= from);
  if (to) out = out.filter(t => t.date <= to);
  if (type) out = out.filter(t => t.type === type);
  if (category) out = out.filter(t => t.category.toLowerCase() === String(category).toLowerCase());
  if (q) {
    const needle = String(q).toLowerCase();
    out = out.filter(t => [t.title, t.category, t.merchant, t.notes].some(v => String(v || '').toLowerCase().includes(needle)));
  }
  const s = sort || 'newest';
  out.sort((a, b) => {
    if (s === 'oldest') return a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt);
    if (s === 'amount_desc') return b.amount - a.amount;
    if (s === 'amount_asc') return a.amount - b.amount;
    // newest
    return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
  });
  return out;
}

function computeSummary(transactions, budgets, month) {
  let items = transactions;
  if (month && /^\d{4}-\d{2}$/.test(month)) {
    items = items.filter(t => String(t.date).startsWith(month));
  }
  let income = 0;
  let expense = 0;
  const byCategory = {};
  for (const t of items) {
    if (t.type === 'INCOME') income += Number(t.amount) || 0;
    else {
      const amt = Number(t.amount) || 0;
      expense += amt;
      const cat = t.category || 'Other';
      byCategory[cat] = (byCategory[cat] || 0) + amt;
    }
  }
  income = Math.round(income * 100) / 100;
  expense = Math.round(expense * 100) / 100;
  const balance = Math.round((income - expense) * 100) / 100;

  const categoryBreakdown = Object.entries(byCategory)
    .map(([category, total]) => ({ category, total: Math.round(total * 100) / 100 }))
    .sort((a, b) => b.total - a.total);

  const expenseByCategory = byCategory;
  const budgetUsage = budgets.map(b => {
    const spent = Math.round((expenseByCategory[b.category] || 0) * 100) / 100;
    const monthlyLimit = Number(b.monthlyLimit) || 0;
    const pct = monthlyLimit > 0 ? (spent / monthlyLimit) * 100 : 0;
    return { id: b.id, category: b.category, monthlyLimit, spent, pct };
  });

  return { income, expense, balance, count: items.length, categoryBreakdown, budgetUsage };
}

function serveStatic(req, res, urlPath) {
  let filePath = urlPath === '/' ? '/index.html' : urlPath;
  // prevent path traversal
  const safe = path.normalize(filePath).replace(/^([.][.][/\\])+/, '');
  const full = path.join(PUBLIC_DIR, safe);
  if (!full.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(full, (err, data) => {
    if (err) {
      // SPA-ish fallback to index.html for unknown non-api routes
      if (!path.extname(full)) {
        fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, d2) => {
          if (e2) { res.writeHead(404); res.end('Not found'); return; }
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(d2);
        });
        return;
      }
      res.writeHead(404); res.end('Not found'); return;
    }
    const ext = path.extname(full).toLowerCase();
    const types = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2'
    };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const method = req.method.toUpperCase();

  // GET /api/transactions
  if (method === 'GET' && pathname === '/api/transactions') {
    const items = readJson(TX_FILE);
    const filtered = filterTransactions(items, Object.fromEntries(url.searchParams.entries()));
    return send(res, 200, filtered);
  }

  // POST /api/transactions
  if (method === 'POST' && pathname === '/api/transactions') {
    const body = await parseBody(req);
    const { value, error } = normalizeTx(body, null);
    if (error) return send(res, 400, { error });
    const items = readJson(TX_FILE);
    items.push(value);
    writeJson(TX_FILE, items);
    return send(res, 201, value);
  }

  // PUT /api/transactions/:id
  const txMatch = pathname.match(/^\/api\/transactions\/([^/]+)$/);
  if (txMatch && method === 'PUT') {
    const id = decodeURIComponent(txMatch[1]);
    const body = await parseBody(req);
    const items = readJson(TX_FILE);
    const idx = items.findIndex(t => t.id === id);
    if (idx === -1) return send(res, 404, { error: 'Transaction not found' });
    const { value, error } = normalizeTx(body, items[idx]);
    if (error) return send(res, 400, { error });
    items[idx] = value;
    writeJson(TX_FILE, items);
    return send(res, 200, value);
  }

  // DELETE /api/transactions/:id
  if (txMatch && method === 'DELETE') {
    const id = decodeURIComponent(txMatch[1]);
    const items = readJson(TX_FILE);
    const idx = items.findIndex(t => t.id === id);
    if (idx === -1) return send(res, 404, { error: 'Transaction not found' });
    const [removed] = items.splice(idx, 1);
    writeJson(TX_FILE, items);
    return send(res, 200, { ok: true, id: removed.id });
  }

  // GET /api/budgets
  if (method === 'GET' && pathname === '/api/budgets') {
    const budgets = readJson(BUDGET_FILE);
    budgets.sort((a, b) => a.category.localeCompare(b.category));
    return send(res, 200, budgets);
  }

  // POST /api/budgets (upsert by category name, case-insensitive)
  if (method === 'POST' && pathname === '/api/budgets') {
    const body = await parseBody(req);
    const category = String(body.category || '').trim();
    const monthlyLimit = Number(body.monthlyLimit);
    if (!category) return send(res, 400, { error: 'Category is required' });
    if (!Number.isFinite(monthlyLimit) || monthlyLimit <= 0) return send(res, 400, { error: 'Monthly limit must be greater than 0' });
    const budgets = readJson(BUDGET_FILE);
    const idx = budgets.findIndex(b => b.category.toLowerCase() === category.toLowerCase());
    const now = new Date().toISOString();
    if (idx >= 0) {
      budgets[idx].category = category;
      budgets[idx].monthlyLimit = Math.round(monthlyLimit * 100) / 100;
      budgets[idx].updatedAt = now;
      writeJson(BUDGET_FILE, budgets);
      return send(res, 200, budgets[idx]);
    } else {
      const item = { id: uid(), category, monthlyLimit: Math.round(monthlyLimit * 100) / 100, createdAt: now, updatedAt: now };
      budgets.push(item);
      writeJson(BUDGET_FILE, budgets);
      return send(res, 201, item);
    }
  }

  // DELETE /api/budgets/:id
  const bMatch = pathname.match(/^\/api\/budgets\/([^/]+)$/);
  if (bMatch && method === 'DELETE') {
    const id = decodeURIComponent(bMatch[1]);
    const budgets = readJson(BUDGET_FILE);
    const idx = budgets.findIndex(b => b.id === id);
    if (idx === -1) return send(res, 404, { error: 'Budget not found' });
    const [removed] = budgets.splice(idx, 1);
    writeJson(BUDGET_FILE, budgets);
    return send(res, 200, { ok: true, id: removed.id });
  }

  // GET /api/summary
  if (method === 'GET' && pathname === '/api/summary') {
    const month = url.searchParams.get('month') || '';
    const transactions = readJson(TX_FILE);
    const budgets = readJson(BUDGET_FILE);
    return send(res, 200, computeSummary(transactions, budgets, month));
  }

  return send(res, 404, { error: 'Not found' });
}

function seedDemoData() {
  const txs = readJson(TX_FILE);
  const budgets = readJson(BUDGET_FILE);
  if (txs.length > 0 || budgets.length > 0) return;

  const now = new Date();
  const ym = now.toISOString().slice(0, 7);
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const prevYm = prev.toISOString().slice(0, 7);
  const d = (ymStr, day) => ymStr + '-' + String(day).padStart(2, '0');
  const stamp = new Date().toISOString();

  const demoTx = [
    { title: 'Monthly salary', amount: 4200, type: 'INCOME', category: 'Salary', date: d(ym, 1), merchant: 'Acme Corp', notes: 'March payroll' },
    { title: 'Freelance project', amount: 850, type: 'INCOME', category: 'Freelance', date: d(ym, 10), merchant: 'Side Studio', notes: 'Landing page design' },
    { title: 'Grocery run', amount: 126.40, type: 'EXPENSE', category: 'Food', date: d(ym, 3), merchant: 'Fresh Market', notes: 'Weekly groceries' },
    { title: 'Coffee & snacks', amount: 18.50, type: 'EXPENSE', category: 'Food', date: d(ym, 6), merchant: 'Blue Bottle', notes: '' },
    { title: 'Electric bill', amount: 94.20, type: 'EXPENSE', category: 'Bills', date: d(ym, 5), merchant: 'City Power', notes: 'Utilities' },
    { title: 'Internet', amount: 59.99, type: 'EXPENSE', category: 'Bills', date: d(ym, 5), merchant: 'FastNet', notes: 'Monthly plan' },
    { title: 'Metro pass', amount: 48.00, type: 'EXPENSE', category: 'Transport', date: d(ym, 2), merchant: 'City Transit', notes: '' },
    { title: 'Movie night', amount: 32.00, type: 'EXPENSE', category: 'Entertainment', date: d(ym, 8), merchant: 'Cinema', notes: 'Tickets + popcorn' },
    { title: 'New headphones', amount: 89.99, type: 'EXPENSE', category: 'Shopping', date: d(ym, 11), merchant: 'ElectroMart', notes: '' },
    { title: 'Pharmacy', amount: 24.75, type: 'EXPENSE', category: 'Health', date: d(ym, 9), merchant: 'Care Pharmacy', notes: '' },
    { title: 'Dinner out', amount: 64.30, type: 'EXPENSE', category: 'Food', date: d(prevYm, 22), merchant: 'La Trattoria', notes: 'Last month' }
  ].map(t => ({ id: uid(), ...t, createdAt: stamp, updatedAt: stamp }));

  const demoBudgets = [
    { category: 'Food', monthlyLimit: 500 },
    { category: 'Transport', monthlyLimit: 150 },
    { category: 'Entertainment', monthlyLimit: 120 },
    { category: 'Shopping', monthlyLimit: 200 },
    { category: 'Bills', monthlyLimit: 300 }
  ].map(b => ({ id: uid(), ...b, createdAt: stamp, updatedAt: stamp }));

  writeJson(TX_FILE, demoTx);
  writeJson(BUDGET_FILE, demoBudgets);
  console.log('Seeded demo data.');
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost:' + PORT);
    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url);
    }
    return serveStatic(req, res, decodeURIComponent(url.pathname));
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: 'Internal server error' });
  }
});

ensureData();
seedDemoData();
server.listen(PORT, () => {
  console.log('SpendWise AI running at http://localhost:' + PORT);
});
