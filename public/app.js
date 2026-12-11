(() => {
  'use strict';

  // -------------------- State --------------------
  const state = {
    view: 'dashboard',
    month: new Date().toISOString().slice(0, 7), // YYYY-MM
    transactions: [],
    budgets: [],
    summary: null,
    filters: {
      q: '',
      type: '',
      category: '',
      sort: 'newest'
    },
    editingId: null,
    pendingDeleteId: null
  };

  const CATEGORY_COLORS = [
    '#2f9e7a', '#5b8fd9', '#e7a23c', '#e07a5f', '#8b7bd8',
    '#4bb6c1', '#d46c9e', '#8fa06a', '#b07d62', '#6c8a9a'
  ];

  // -------------------- Utilities --------------------
  const $ = (id) => document.getElementById(id);

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatCurrency(amount) {
    const n = Number(amount) || 0;
    return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  }

  function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return String(iso);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function monthLabel(ym) {
    if (!/^\d{4}-\d{2}$/.test(ym)) return 'All time';
    const d = new Date(ym + '-01T00:00:00');
    return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  }

  function categoryIcon(category, type) {
    const c = String(category || '').toLowerCase();
    if (type === 'INCOME') return '\u2197';
    if (c.includes('food') || c.includes('grocer') || c.includes('restaurant') || c.includes('coffee')) return '\u{1F37D}';
    if (c.includes('transport') || c.includes('taxi') || c.includes('gas') || c.includes('car')) return '\u{1F697}';
    if (c.includes('shop')) return '\u{1F6CD}';
    if (c.includes('entertain') || c.includes('movie') || c.includes('game')) return '\u{1F3AC}';
    if (c.includes('bill') || c.includes('util')) return '\u{1F4C4}';
    if (c.includes('health') || c.includes('medical')) return '\u{1F48A}';
    if (c.includes('educat') || c.includes('book')) return '\u{1F4DA}';
    if (c.includes('travel')) return '\u2708';
    if (c.includes('rent') || c.includes('home')) return '\u{1F3E0}';
    if (c.includes('salary')) return '\u{1F4BC}';
    if (c.includes('freelance')) return '\u{1F4BB}';
    return '\u{1F4B8}';
  }

  function colorForCategory(name) {
    let hash = 0;
    const s = String(name || '');
    for (let i = 0; i < s.length; i++) hash = s.charCodeAt(i) + ((hash << 5) - hash);
    return CATEGORY_COLORS[Math.abs(hash) % CATEGORY_COLORS.length];
  }

  function debounce(fn, delay) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), delay);
    };
  }

  function showToast(message, type = 'info') {
    const container = $('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast ' + type;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => { el.remove(); }, 3000);
  }

  function todayISO() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  // -------------------- API --------------------
  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Request failed (' + res.status + ')');
    }
    return data;
  }

  const API = {
    getTransactions(params = {}) {
      const qs = new URLSearchParams();
      Object.entries(params).forEach(([k, v]) => { if (v !== '' && v !== null && v !== undefined) qs.set(k, v); });
      const suffix = qs.toString() ? '?' + qs.toString() : '';
      return api('/api/transactions' + suffix);
    },
    createTransaction(payload) {
      return api('/api/transactions', { method: 'POST', body: JSON.stringify(payload) });
    },
    updateTransaction(id, payload) {
      return api('/api/transactions/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify(payload) });
    },
    deleteTransaction(id) {
      return api('/api/transactions/' + encodeURIComponent(id), { method: 'DELETE' });
    },
    getBudgets() {
      return api('/api/budgets');
    },
    saveBudget(payload) {
      return api('/api/budgets', { method: 'POST', body: JSON.stringify(payload) });
    },
    deleteBudget(id) {
      return api('/api/budgets/' + encodeURIComponent(id), { method: 'DELETE' });
    },
    getSummary(month) {
      const qs = month ? '?month=' + encodeURIComponent(month) : '';
      return api('/api/summary' + qs);
    }
  };
  // -------------------- Rendering --------------------
  function renderSummary() {
    const s = state.summary || { income: 0, expense: 0, balance: 0, count: 0 };
    $('statBalance').textContent = formatCurrency(s.balance);
    $('statIncome').textContent = formatCurrency(s.income);
    $('statExpense').textContent = formatCurrency(s.expense);
    $('statCount').textContent = String(s.count || 0);

    const periodLabel = state.month ? monthLabel(state.month) : 'All time';
    $('statBalanceMeta').textContent = state.month ? 'Net for ' + periodLabel : 'Income minus expenses';
    $('statIncomeMeta').textContent = 'For ' + periodLabel.toLowerCase();
    $('statExpenseMeta').textContent = 'For ' + periodLabel.toLowerCase();
    $('statCountMeta').textContent = 'Recorded in ' + periodLabel.toLowerCase();

    // Sidebar
    $('sidebarBalance').textContent = formatCurrency(s.balance);
    const spentPct = s.income > 0 ? Math.min(100, Math.round((s.expense / s.income) * 100)) : (s.expense > 0 ? 100 : 0);
    $('sidebarMeter').style.width = spentPct + '%';
    $('sidebarSpentPct').textContent = spentPct + '%';
    $('sidebarNote').textContent = state.month ? 'Available in ' + periodLabel : 'Available balance';
  }

  function txRowHtml(t, options = {}) {
    const showNotes = !!options.showNotes;
    const amountClass = t.type === 'INCOME' ? 'income' : 'expense';
    const sign = t.type === 'INCOME' ? '+' : '-';
    const icon = categoryIcon(t.category, t.type);
    const merchant = t.merchant ? '<div class="tx-merchant">' + escapeHtml(t.merchant) + '</div>' : '';
    const notesCell = showNotes ? '<td class="tx-notes" title="' + escapeHtml(t.notes || '') + '">' + escapeHtml(t.notes || '\u2014') + '</td>' : '';
    return '' +
      '<tr data-id="' + escapeHtml(t.id) + '">' +
        '<td>' +
          '<div class="tx-name">' +
            '<div class="tx-icon ' + amountClass + '" aria-hidden="true">' + icon + '</div>' +
            '<div>' +
              '<div class="tx-title">' + escapeHtml(t.title) + '</div>' +
              merchant +
            '</div>' +
          '</div>' +
        '</td>' +
        '<td><span class="category-pill">' + escapeHtml(t.category || 'Other') + '</span></td>' +
        '<td><span class="tx-date">' + formatDate(t.date) + '</span></td>' +
        notesCell +
        '<td class="align-right"><span class="amount ' + amountClass + '">' + sign + formatCurrency(t.amount) + '</span></td>' +
        '<td class="align-right">' +
          '<div class="row-actions">' +
            '<button class="action-btn edit" data-action="edit" data-id="' + escapeHtml(t.id) + '" aria-label="Edit transaction" title="Edit">' +
              '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M4 20h4l10.2-10.2a1 1 0 0 0 0-1.4l-2.6-2.6a1 1 0 0 0-1.4 0L4 16v4Z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="m12.5 6.5 3 3" stroke="currentColor" stroke-width="1.6"/></svg>' +
            '</button>' +
            '<button class="action-btn delete" data-action="delete" data-id="' + escapeHtml(t.id) + '" aria-label="Delete transaction" title="Delete">' +
              '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M5 7h14M9 7V5h6v2M8 7l1 12h6l1-12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M10 11v5m4-5v5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' +
            '</button>' +
          '</div>' +
        '</td>' +
      '</tr>';
  }

  function renderRecentTransactions() {
    const tbody = $('recentTxBody');
    const items = state.transactions.slice(0, 6);
    tbody.innerHTML = items.map(t => txRowHtml(t, { showNotes: false })).join('');
    $('recentEmpty').classList.toggle('show', items.length === 0);
  }

  function renderAllTransactions() {
    const tbody = $('allTxBody');
    tbody.innerHTML = state.transactions.map(t => txRowHtml(t, { showNotes: true })).join('');
    $('allEmpty').classList.toggle('show', state.transactions.length === 0);
  }

  function renderCategoryChart() {
    const breakdown = (state.summary && state.summary.categoryBreakdown) ? state.summary.categoryBreakdown : [];
    const canvas = $('categoryChart');
    const ctx = canvas.getContext('2d');
    const size = canvas.width;
    const cx = size / 2;
    const cy = size / 2;
    const radius = size * 0.42;
    const inner = size * 0.28;
    ctx.clearRect(0, 0, size, size);

    const total = breakdown.reduce((s, item) => s + Number(item.total || 0), 0);
    $('chartTotal').textContent = formatCurrency(total);

    const legend = $('chartLegend');
    legend.innerHTML = '';
    $('chartEmpty').classList.toggle('show', breakdown.length === 0);
    canvas.style.display = breakdown.length === 0 ? 'none' : 'block';
    const center = document.querySelector('.chart-center');
    if (center) center.style.display = breakdown.length === 0 ? 'none' : 'flex';

    if (breakdown.length === 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.arc(cx, cy, inner, Math.PI * 2, 0, true);
      ctx.fillStyle = '#edf1f0';
      ctx.fill();
      return;
    }

    let start = -Math.PI / 2;
    breakdown.forEach((item) => {
      const value = Number(item.total || 0);
      const angle = total > 0 ? (value / total) * Math.PI * 2 : 0;
      const end = start + angle;
      const color = colorForCategory(item.category);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(start) * inner, cy + Math.sin(start) * inner);
      ctx.arc(cx, cy, radius, start, end);
      ctx.arc(cx, cy, inner, end, start, true);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.fill();

      const pct = total > 0 ? Math.round((value / total) * 100) : 0;
      const li = document.createElement('li');
      li.className = 'legend-item';
      li.innerHTML =
        '<span class="legend-dot" style="background:' + color + '"></span>' +
        '<span class="legend-name" title="' + escapeHtml(item.category) + '">' + escapeHtml(item.category) + '</span>' +
        '<span class="legend-value">' + formatCurrency(value) + '</span>' +
        '<span class="legend-pct">' + pct + '%</span>';
      legend.appendChild(li);
      start = end;
    });
  }

  function budgetItemHtml(b, options = {}) {
    const showActions = !!options.showActions;
    const spent = Number(b.spent || 0);
    const limit = Number(b.monthlyLimit || 0);
    const pct = limit > 0 ? (spent / limit) * 100 : 0;
    const capped = Math.min(100, pct);
    const over = spent > limit;
    const warn = !over && pct >= 80;
    const fillClass = over ? 'over' : (warn ? 'warn' : '');
    const remaining = limit - spent;
    const metaRight = over
      ? '<span class="over-text">Over by ' + formatCurrency(Math.abs(remaining)) + '</span>'
      : '<span>' + formatCurrency(remaining) + ' left</span>';
    const actions = showActions
      ? '<div class="budget-actions">' +
          '<button class="action-btn delete" data-action="delete-budget" data-id="' + escapeHtml(b.id) + '" aria-label="Delete budget" title="Delete">' +
            '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M5 7h14M9 7V5h6v2M8 7l1 12h6l1-12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M10 11v5m4-5v5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>' +
          '</button>' +
        '</div>'
      : '';

    return '' +
      '<div class="budget-item">' +
        '<div class="budget-head">' +
          '<div class="budget-head-left">' +
            '<div class="budget-top">' +
              '<span class="budget-name">' + escapeHtml(b.category) + '</span>' +
              '<span class="budget-nums"><strong>' + formatCurrency(spent) + '</strong> / ' + formatCurrency(limit) + '</span>' +
            '</div>' +
            '<div class="budget-bar"><div class="budget-bar-fill ' + fillClass + '" style="width:' + capped + '%"></div></div>' +
            '<div class="budget-meta"><span>' + Math.round(pct) + '% used</span>' + metaRight + '</div>' +
          '</div>' +
          actions +
        '</div>' +
      '</div>';
  }

  function renderBudgets() {
    const list = (state.summary && state.summary.budgetUsage) ? state.summary.budgetUsage : [];
    const sorted = list.slice().sort((a, b) => (b.pct || 0) - (a.pct || 0));

    const preview = $('budgetPreviewList');
    preview.innerHTML = sorted.slice(0, 4).map(b => budgetItemHtml(b, { showActions: false })).join('');
    $('budgetPreviewEmpty').classList.toggle('show', sorted.length === 0);

    const full = $('budgetFullList');
    full.innerHTML = sorted.map(b => budgetItemHtml(b, { showActions: true })).join('');
    $('budgetFullEmpty').classList.toggle('show', sorted.length === 0);
  }

  function renderCategoryFilterOptions() {
    const select = $('categoryFilter');
    const current = state.filters.category;
    const categories = Array.from(new Set(state.transactions.map(t => t.category).filter(Boolean)));
    (state.budgets || []).forEach(b => { if (b.category && !categories.includes(b.category)) categories.push(b.category); });
    categories.sort((a, b) => a.localeCompare(b));

    const options = ['<option value="">All categories</option>'].concat(
      categories.map(c => '<option value="' + escapeHtml(c) + '"' + (c === current ? ' selected' : '') + '>' + escapeHtml(c) + '</option>')
    );
    select.innerHTML = options.join('');
  }
  function renderInsights() {
    const list = $('insightList');
    const empty = $('insightEmpty');
    const s = state.summary || { income: 0, expense: 0, balance: 0, count: 0, categoryBreakdown: [], budgetUsage: [] };
    const insights = [];

    if (!s.count) {
      list.innerHTML = '';
      empty.classList.add('show');
      return;
    }

    // Savings rate / balance
    if (s.income > 0) {
      const rate = Math.round(((s.income - s.expense) / s.income) * 100);
      if (rate >= 20) {
        insights.push({ tone: 'good', icon: '&#10003;', title: 'Healthy savings rate', text: 'You are keeping about ' + rate + '% of your income this period. Nice work staying ahead.' });
      } else if (rate >= 0) {
        insights.push({ tone: 'warn', icon: '!', title: 'Tight savings margin', text: 'You are saving about ' + rate + '% of your income. Aim for 20% to build a cushion.' });
      } else {
        insights.push({ tone: 'danger', icon: '!', title: 'Spending exceeds income', text: 'You spent ' + formatCurrency(Math.abs(s.balance)) + ' more than you earned this period. Review recent expenses to rebalance.' });
      }
    } else if (s.expense > 0) {
      insights.push({ tone: 'info', icon: 'i', title: 'No income recorded', text: 'You have expenses this period but no income recorded. Add income entries for a complete picture.' });
    }

    // Top category
    const breakdown = s.categoryBreakdown || [];
    if (breakdown.length > 0 && s.expense > 0) {
      const top = breakdown[0];
      const pct = Math.round((top.total / s.expense) * 100);
      insights.push({ tone: 'info', icon: '&#9679;', title: 'Top spending category', text: top.category + ' leads your spending at ' + formatCurrency(top.total) + ' (' + pct + '% of expenses).' });
    }

    // Budget warnings
    const over = (s.budgetUsage || []).filter(b => b.monthlyLimit > 0 && b.spent > b.monthlyLimit);
    const near = (s.budgetUsage || []).filter(b => b.monthlyLimit > 0 && b.spent <= b.monthlyLimit && (b.spent / b.monthlyLimit) >= 0.8);
    if (over.length > 0) {
      const names = over.slice(0, 2).map(b => b.category).join(', ');
      insights.push({ tone: 'danger', icon: '!', title: 'Budget limit exceeded', text: 'You are over budget in ' + names + (over.length > 2 ? ' and more' : '') + '. Consider adjusting spending or the limit.' });
    } else if (near.length > 0) {
      const names = near.slice(0, 2).map(b => b.category).join(', ');
      insights.push({ tone: 'warn', icon: '!', title: 'Approaching budget limits', text: names + (near.length > 2 ? ' and others are' : ' is') + ' above 80% of the monthly limit.' });
    } else if ((s.budgetUsage || []).length > 0) {
      insights.push({ tone: 'good', icon: '&#10003;', title: 'Budgets on track', text: 'All your budgets are within limits so far. Keep it up.' });
    }

    // No budgets nudge
    if ((s.budgetUsage || []).length === 0 && s.expense > 0) {
      insights.push({ tone: 'info', icon: '&#9733;', title: 'Set a budget', text: 'Create budgets for your top categories to get clearer spending guardrails.' });
    }

    // Limit to 3 insights
    const shown = insights.slice(0, 3);
    list.innerHTML = shown.map(i => {
      const toneClass = i.tone === 'warn' ? 'warn' : (i.tone === 'danger' ? 'danger' : (i.tone === 'info' ? 'info' : ''));
      return '<li class="insight-item">' +
        '<div class="insight-icon ' + toneClass + '" aria-hidden="true">' + i.icon + '</div>' +
        '<div>' +
          '<div class="insight-title">' + escapeHtml(i.title) + '</div>' +
          '<div class="insight-text">' + escapeHtml(i.text) + '</div>' +
        '</div>' +
      '</li>';
    }).join('');
    empty.classList.toggle('show', shown.length === 0);
  }

  function renderAll() {
    renderSummary();
    renderRecentTransactions();
    renderAllTransactions();
    renderCategoryChart();
    renderBudgets();
    renderCategoryFilterOptions();
    renderInsights();
  }
  // -------------------- Data loading --------------------
  async function loadData() {
    try {
      const params = { sort: state.filters.sort };
      if (state.month) {
        params.from = state.month + '-01';
        const [y, m] = state.month.split('-').map(Number);
        const last = new Date(y, m, 0).getDate();
        params.to = state.month + '-' + String(last).padStart(2, '0');
      }
      if (state.filters.q) params.q = state.filters.q;
      if (state.filters.type) params.type = state.filters.type;
      if (state.filters.category) params.category = state.filters.category;

      const [transactions, summary, budgets] = await Promise.all([
        API.getTransactions(params),
        API.getSummary(state.month),
        API.getBudgets()
      ]);

      state.transactions = transactions;
      state.summary = summary;
      state.budgets = budgets;
      renderAll();
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Failed to load data', 'error');
    }
  }

  // -------------------- Navigation --------------------
  function setView(view) {
    state.view = view;
    document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-view') === view);
    });
    document.querySelectorAll('.view').forEach(section => {
      section.classList.toggle('active', section.id === 'view-' + view);
    });

    const titles = {
      dashboard: { eyebrow: 'Overview', title: 'Dashboard', subtitle: 'A clear snapshot of your finances.' },
      transactions: { eyebrow: 'Manage', title: 'Transactions', subtitle: 'Search, filter, and manage your records.' },
      budgets: { eyebrow: 'Plan', title: 'Budgets', subtitle: 'Set limits and keep your spending on track.' }
    };
    const t = titles[view] || titles.dashboard;
    $('pageEyebrow').textContent = t.eyebrow;
    $('pageTitle').textContent = t.title;
    $('pageSubtitle').textContent = t.subtitle;
  }

  // -------------------- Modal --------------------
  function openTxModal(tx) {
    state.editingId = tx ? tx.id : null;
    $('txModalEyebrow').textContent = tx ? 'Edit entry' : 'New entry';
    $('txModalTitle').textContent = tx ? 'Edit transaction' : 'Add transaction';
    $('saveTxBtn').textContent = tx ? 'Update transaction' : 'Save transaction';
    $('txFormError').textContent = '';

    $('txId').value = tx ? tx.id : '';
    $('txTitle').value = tx ? tx.title : '';
    $('txAmount').value = tx ? tx.amount : '';
    $('txDate').value = tx ? String(tx.date).slice(0, 10) : todayISO();
    $('txCategory').value = tx ? tx.category : '';
    $('txMerchant').value = tx ? (tx.merchant || '') : '';
    $('txNotes').value = tx ? (tx.notes || '') : '';
    setTxType(tx ? tx.type : 'EXPENSE');

    $('txModal').classList.add('show');
    document.body.style.overflow = 'hidden';
    setTimeout(() => $('txTitle').focus(), 50);
  }

  function closeTxModal() {
    $('txModal').classList.remove('show');
    document.body.style.overflow = '';
    state.editingId = null;
    $('txFormError').textContent = '';
  }

  function setTxType(type) {
    const t = type === 'INCOME' ? 'INCOME' : 'EXPENSE';
    $('txType').value = t;
    document.querySelectorAll('.type-btn[data-type]').forEach(btn => {
      btn.classList.toggle('active', btn.getAttribute('data-type') === t);
    });
  }

  function openConfirmModal(tx) {
    state.pendingDeleteId = tx.id;
    $('confirmTitle').textContent = 'Delete transaction';
    $('confirmMessage').textContent = 'Delete "' + tx.title + '"? This action cannot be undone.';
    $('confirmModal').classList.add('show');
  }

  function closeConfirmModal() {
    state.pendingDeleteId = null;
    $('confirmModal').classList.remove('show');
  }

  // -------------------- Event Handlers --------------------
  async function handleTxSubmit(e) {
    e.preventDefault();
    const payload = {
      title: $('txTitle').value.trim(),
      amount: parseFloat($('txAmount').value),
      type: $('txType').value,
      category: $('txCategory').value.trim(),
      date: $('txDate').value,
      merchant: $('txMerchant').value.trim(),
      notes: $('txNotes').value.trim()
    };

    const errEl = $('txFormError');
    errEl.textContent = '';

    if (!payload.title) { errEl.textContent = 'Title is required.'; return; }
    if (!Number.isFinite(payload.amount) || payload.amount <= 0) { errEl.textContent = 'Enter a valid amount greater than 0.'; return; }
    if (!payload.date) { errEl.textContent = 'Date is required.'; return; }
    if (!payload.category) { errEl.textContent = 'Category is required.'; return; }

    const btn = $('saveTxBtn');
    btn.disabled = true;
    btn.textContent = 'Saving...';
    try {
      if (state.editingId) {
        await API.updateTransaction(state.editingId, payload);
        showToast('Transaction updated', 'success');
      } else {
        await API.createTransaction(payload);
        showToast('Transaction added', 'success');
      }
      closeTxModal();
      await loadData();
    } catch (err) {
      errEl.textContent = err.message || 'Could not save transaction.';
    } finally {
      btn.disabled = false;
      btn.textContent = state.editingId ? 'Update transaction' : 'Save transaction';
    }
  }

  async function handleDeleteConfirm() {
    const id = state.pendingDeleteId;
    if (!id) return;
    const btn = $('confirmOkBtn');
    btn.disabled = true;
    btn.textContent = 'Deleting...';
    try {
      await API.deleteTransaction(id);
      closeConfirmModal();
      showToast('Transaction deleted', 'success');
      await loadData();
    } catch (err) {
      showToast(err.message || 'Could not delete transaction', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Delete';
    }
  }

  async function handleBudgetSubmit(e) {
    e.preventDefault();
    const category = $('budgetCategory').value.trim();
    const monthlyLimit = parseFloat($('budgetLimit').value);
    if (!category) { showToast('Category is required', 'error'); return; }
    if (!Number.isFinite(monthlyLimit) || monthlyLimit <= 0) { showToast('Enter a valid monthly limit', 'error'); return; }
    try {
      await API.saveBudget({ category, monthlyLimit });
      $('budgetCategory').value = '';
      $('budgetLimit').value = '';
      showToast('Budget saved', 'success');
      await loadData();
    } catch (err) {
      showToast(err.message || 'Could not save budget', 'error');
    }
  }

  async function handleBudgetDelete(id) {
    try {
      await API.deleteBudget(id);
      showToast('Budget removed', 'success');
      await loadData();
    } catch (err) {
      showToast(err.message || 'Could not delete budget', 'error');
    }
  }

  function handleTableClick(e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    const id = btn.getAttribute('data-id');
    if (!id) return;

    if (action === 'edit') {
      const tx = state.transactions.find(t => t.id === id);
      if (tx) openTxModal(tx);
    } else if (action === 'delete') {
      const tx = state.transactions.find(t => t.id === id);
      if (tx) openConfirmModal(tx);
    } else if (action === 'delete-budget') {
      handleBudgetDelete(id);
    }
  }

  // -------------------- Wiring --------------------
  function bindEvents() {
    document.querySelectorAll('.nav-item[data-view]').forEach(btn => {
      btn.addEventListener('click', () => setView(btn.getAttribute('data-view')));
    });
    $('seeAllTxBtn').addEventListener('click', () => setView('transactions'));
    $('manageBudgetsBtn').addEventListener('click', () => setView('budgets'));

    const monthInput = $('monthFilter');
    monthInput.value = state.month;
    monthInput.addEventListener('change', () => {
      state.month = monthInput.value;
      loadData();
    });

    $('openAddBtn').addEventListener('click', () => openTxModal(null));
    $('closeModalBtn').addEventListener('click', closeTxModal);
    $('cancelTxBtn').addEventListener('click', closeTxModal);
    $('txForm').addEventListener('submit', handleTxSubmit);

    document.querySelectorAll('.type-btn[data-type]').forEach(btn => {
      btn.addEventListener('click', () => setTxType(btn.getAttribute('data-type')));
    });

    $('txModal').addEventListener('click', (e) => {
      if (e.target === $('txModal')) closeTxModal();
    });
    $('confirmModal').addEventListener('click', (e) => {
      if (e.target === $('confirmModal')) closeConfirmModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeTxModal();
        closeConfirmModal();
      }
    });

    $('confirmCancelBtn').addEventListener('click', closeConfirmModal);
    $('confirmOkBtn').addEventListener('click', handleDeleteConfirm);

    $('recentTxBody').addEventListener('click', handleTableClick);
    $('allTxBody').addEventListener('click', handleTableClick);
    $('budgetFullList').addEventListener('click', handleTableClick);

    const onFilterChange = debounce(() => {
      state.filters.q = $('searchInput').value.trim();
      state.filters.type = $('typeFilter').value;
      state.filters.category = $('categoryFilter').value;
      state.filters.sort = $('sortFilter').value;
      loadData();
    }, 300);

    const applyFiltersNow = () => {
      state.filters.q = $('searchInput').value.trim();
      state.filters.type = $('typeFilter').value;
      state.filters.category = $('categoryFilter').value;
      state.filters.sort = $('sortFilter').value;
      loadData();
    };

    $('searchInput').addEventListener('input', onFilterChange);
    $('typeFilter').addEventListener('change', applyFiltersNow);
    $('categoryFilter').addEventListener('change', applyFiltersNow);
    $('sortFilter').addEventListener('change', applyFiltersNow);

    $('budgetForm').addEventListener('submit', handleBudgetSubmit);
  }

  // -------------------- Init --------------------
  function init() {
    bindEvents();
    setView('dashboard');
    $('monthFilter').value = state.month;
    loadData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
