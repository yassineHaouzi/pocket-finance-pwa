import './style.css';

const STORAGE_KEY = 'pocket-finance-v1';
const categories = {
  expense: ['Food & dining', 'Transport', 'Shopping', 'Bills & utilities', 'Health', 'Entertainment', 'Home', 'Travel', 'Other'],
  income: ['Salary', 'Freelance', 'Business', 'Investment', 'Gift', 'Other']
};
const accountTypes = {
  bank: { label: 'Bank', icon: '▦' },
  cash: { label: 'Cash', icon: '¤' },
  card: { label: 'Card', icon: '▭' },
  savings: { label: 'Savings', icon: '◎' }
};
// owesMe: +1 means the friend owes me more afterwards. account: effect on the linked account.
const debtKinds = {
  lent:      { owesMe: +1, account: -1, text: name => `You lent ${name}` },
  borrowed:  { owesMe: -1, account: +1, text: name => `${name} lent you` },
  paid_me:   { owesMe: -1, account: +1, text: name => `${name} paid you back` },
  paid_them: { owesMe: +1, account: -1, text: name => `You paid ${name} back` }
};
const ME = 'me'; // member id for the phone's owner inside trips
const palette = ['#8b9cf7','#62c6a5','#f2b66d','#dc8da9','#79b7d8','#b49be8','#d5a66e','#9aa8b8'];
const $ = (id) => document.getElementById(id);
const round2 = (v) => Math.round(v * 100) / 100;
const isZero = (v) => Math.abs(v) < 0.005;

let state; // loaded in init(), after every helper below is defined
let activeType = 'expense';
let debtKind = 'lent';
let currentFriendId = null;
let currentTripId = null;
let toastTimer;

/* ---------- storage ---------- */
function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
function dateOnly(date = new Date()) {
  const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 10);
}
const validDate = (d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : dateOnly());
const positive = (v) => Number.isFinite(Number(v)) && Number(v) > 0;

function defaultAccounts() {
  return [
    { id: 'acc-bank', name: 'Bank account', type: 'bank', opening: 0 },
    { id: 'acc-cash', name: 'Cash', type: 'cash', opening: 0 }
  ];
}
function normalizeState(raw) {
  let accounts = (Array.isArray(raw?.accounts) ? raw.accounts : []).filter(a => a && a.id).map(a => ({
    id: String(a.id), name: String(a.name || 'Account').slice(0, 40), type: accountTypes[a.type] ? a.type : 'bank', opening: Number(a.opening) || 0
  }));
  if (!accounts.length) accounts = defaultAccounts();
  const accountIds = new Set(accounts.map(a => a.id));
  const fallback = accounts[0].id;
  const transactions = (Array.isArray(raw?.transactions) ? raw.transactions : [])
    .filter(t => t && t.id && (t.type === 'income' || t.type === 'expense') && positive(t.amount))
    .map(t => ({
      id: String(t.id), type: t.type, amount: Number(t.amount), description: String(t.description || ''),
      category: String(t.category || 'Other'), date: validDate(t.date), note: String(t.note || ''),
      accountId: accountIds.has(String(t.accountId)) ? String(t.accountId) : fallback, createdAt: Number(t.createdAt) || 0
    }));
  const transfers = (Array.isArray(raw?.transfers) ? raw.transfers : [])
    .filter(t => t && t.id && positive(t.amount) && accountIds.has(String(t.fromId)) && accountIds.has(String(t.toId)) && String(t.fromId) !== String(t.toId))
    .map(t => ({
      id: String(t.id), fromId: String(t.fromId), toId: String(t.toId), amount: Number(t.amount),
      date: validDate(t.date), note: String(t.note || ''), createdAt: Number(t.createdAt) || 0
    }));
  const people = (Array.isArray(raw?.people) ? raw.people : []).filter(p => p && p.id).map(p => ({
    id: String(p.id), name: String(p.name || 'Friend').slice(0, 40), archived: !!p.archived, createdAt: Number(p.createdAt) || 0
  }));
  const personIds = new Set(people.map(p => p.id));
  const debts = (Array.isArray(raw?.debts) ? raw.debts : [])
    .filter(d => d && d.id && debtKinds[d.kind] && personIds.has(String(d.personId)) && positive(d.amount))
    .map(d => ({
      id: String(d.id), personId: String(d.personId), kind: d.kind, amount: Number(d.amount), description: String(d.description || ''),
      date: validDate(d.date), accountId: accountIds.has(String(d.accountId)) ? String(d.accountId) : '', createdAt: Number(d.createdAt) || 0
    }));
  const list = (v) => (Array.isArray(v) ? v : []);
  const trips = list(raw?.trips).filter(t => t && t.id).map(t => ({
    id: String(t.id), name: String(t.name || 'Trip').slice(0, 50), createdAt: Number(t.createdAt) || 0,
    memberIds: [...new Set([ME, ...list(t.memberIds).map(String).filter(id => id === ME || personIds.has(id))])]
  }));
  const tripMembers = new Map(trips.map(t => [t.id, new Set(t.memberIds)]));
  const tripExpenses = list(raw?.tripExpenses)
    .filter(e => e && e.id && positive(e.amount) && tripMembers.has(String(e.tripId)))
    .map(e => {
      const members = tripMembers.get(String(e.tripId));
      return {
        id: String(e.id), tripId: String(e.tripId), description: String(e.description || ''), amount: Number(e.amount),
        category: categories.expense.includes(e.category) ? e.category : 'Other', paidBy: String(e.paidBy),
        accountId: String(e.paidBy) === ME && accountIds.has(String(e.accountId)) ? String(e.accountId) : '',
        splitAmong: [...new Set(list(e.splitAmong).map(String))].filter(id => members.has(id)),
        date: validDate(e.date), createdAt: Number(e.createdAt) || 0
      };
    })
    .filter(e => tripMembers.get(e.tripId).has(e.paidBy) && e.splitAmong.length);
  const tripPayments = list(raw?.tripPayments)
    .filter(p => p && p.id && positive(p.amount) && tripMembers.has(String(p.tripId)))
    .map(p => ({
      id: String(p.id), tripId: String(p.tripId), from: String(p.from), to: String(p.to), amount: Number(p.amount),
      accountId: (String(p.from) === ME || String(p.to) === ME) && accountIds.has(String(p.accountId)) ? String(p.accountId) : '',
      date: validDate(p.date), createdAt: Number(p.createdAt) || 0
    }))
    .filter(p => p.from !== p.to && tripMembers.get(p.tripId).has(p.from) && tripMembers.get(p.tripId).has(p.to));
  return {
    currency: typeof raw?.currency === 'string' && raw.currency ? raw.currency : 'MAD',
    accounts, transactions, transfers, people, debts, trips, tripExpenses, tripPayments,
    lastBackupAt: Number(raw?.lastBackupAt) || 0
  };
}
function loadState() {
  let raw = null;
  try { raw = JSON.parse(localStorage.getItem(STORAGE_KEY)); }
  catch (err) { console.error('Could not read saved data', err); }
  return normalizeState(raw);
}
function persist() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); return true; }
  catch (err) { console.error('Could not save data', err); showToast('Could not save — browser storage is full or blocked.'); return false; }
}

/* ---------- helpers ---------- */
function money(value) {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: state.currency, minimumFractionDigits: 2 }).format(value); }
  catch { return `${state.currency} ${Number(value).toFixed(2)}`; }
}
function shortDate(date) {
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(`${date}T12:00:00`));
}
function isThisMonth(date) {
  const d = new Date(`${date}T12:00:00`), now = new Date();
  return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
}
function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function showToast(message) {
  // An open modal sits in the browser's top layer, so show the toast inside it to keep it visible.
  const openDialogs = document.querySelectorAll('dialog[open]');
  const host = openDialogs[openDialogs.length - 1] || document.body;
  if ($('toast').parentElement !== host) host.append($('toast'));
  $('toast').textContent = message; $('toast').classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2600);
}
const accountById = (id) => state.accounts.find(a => a.id === id);
const personById = (id) => state.people.find(p => p.id === id);
const activePeople = () => state.people.filter(p => !p.archived).sort((a, b) => a.name.localeCompare(b.name));
const byNewest = (a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt;

function accountBalance(id) {
  const acc = accountById(id);
  let total = acc ? acc.opening : 0;
  for (const t of state.transactions) if (t.accountId === id) total += t.type === 'income' ? t.amount : -t.amount;
  for (const d of state.debts) if (d.accountId === id) total += debtKinds[d.kind].account * d.amount;
  for (const t of state.transfers) { if (t.fromId === id) total -= t.amount; if (t.toId === id) total += t.amount; }
  for (const e of state.tripExpenses) if (e.paidBy === ME && e.accountId === id) total -= e.amount;
  for (const p of state.tripPayments) if (p.accountId === id) total += p.to === ME ? p.amount : -p.amount;
  return round2(total);
}

/* ---------- deleting without changing balances ---------- */
// How much each record changed each account, as { accountId: signedAmount }.
function addEffect(map, accountId, delta) {
  if (!accountId || !accountById(accountId)) return;
  map[accountId] = round2((map[accountId] || 0) + delta);
}
const effectsOf = {
  transaction: (t) => { const m = {}; addEffect(m, t.accountId, t.type === 'income' ? t.amount : -t.amount); return m; },
  transfer: (t) => { const m = {}; addEffect(m, t.fromId, -t.amount); addEffect(m, t.toId, t.amount); return m; },
  debt: (d) => { const m = {}; addEffect(m, d.accountId, debtKinds[d.kind].account * d.amount); return m; },
  tripExpense: (e) => { const m = {}; if (e.paidBy === ME) addEffect(m, e.accountId, -e.amount); return m; },
  tripPayment: (p) => { const m = {}; addEffect(m, p.accountId, p.to === ME ? p.amount : -p.amount); return m; }
};
function mergeEffects(maps) {
  const m = {};
  maps.forEach(x => Object.entries(x).forEach(([id, v]) => addEffect(m, id, v)));
  return m;
}
let deleteResolver = null;
// Ask how to delete. Resolves 'keep' (balances stay as they are), 'undo' (balances change back) or null (cancelled).
function askDelete(title, message, effects = {}) {
  const entries = Object.entries(effects).filter(([, v]) => !isZero(v));
  $('deleteTitle').textContent = title;
  $('deleteMessage').textContent = message;
  $('deleteMessage').hidden = !message;
  $('deleteEffects').innerHTML = entries.map(([id, v]) => `<li><span>${escapeHtml(accountById(id).name)}</span><strong class="${v > 0 ? 'income' : 'expense'}">${v > 0 ? '+' : '−'}${money(Math.abs(v))}</strong></li>`).join('');
  const moved = entries.length > 0;
  $('deleteEffectsBox').hidden = !moved;
  $('deleteKeepBtn').textContent = moved ? 'Delete, keep my balance' : 'Delete';
  $('deleteKeepBtn').className = moved ? 'primary-button full-button' : 'danger-button full-button';
  ['deleteKeepHint', 'deleteUndoBtn', 'deleteUndoHint'].forEach(id => { $(id).hidden = !moved; });
  if (deleteResolver) deleteResolver(null);
  $('deleteDialog').returnValue = '';
  $('deleteDialog').showModal();
  return new Promise(resolve => { deleteResolver = resolve; });
}
// "Keep my balance": move each change into the account's starting amount, so the total stays the same.
function keepBalances(choice, effects) {
  if (choice !== 'keep') return;
  for (const [id, v] of Object.entries(effects)) {
    const acc = accountById(id);
    if (acc) acc.opening = round2(acc.opening + v);
  }
}
function deletedToast(choice, effects, what) {
  const moved = Object.values(effects).some(v => !isZero(v));
  return `${what} deleted${moved ? (choice === 'keep' ? ' · balance kept' : ' · balance updated') : ''}`;
}
// Shared flow: ask, then remove the record(s) and keep or undo their account effects.
async function confirmDelete({ title, message = '', effects = {}, remove, what, afterRemove }) {
  const choice = await askDelete(title, message, effects);
  if (!choice) return false;
  keepBalances(choice, effects);
  remove();
  afterRemove?.();
  if (persist()) showToast(deletedToast(choice, effects, what));
  render();
  return true;
}

/* ---------- trip maths ---------- */
const tripById = (id) => state.trips.find(t => t.id === id);
const memberName = (id) => (id === ME ? 'You' : personById(id)?.name || 'Someone');
const memberObject = (id) => (id === ME ? 'you' : memberName(id)); // "Karim paid you"
// Split an amount equally in whole cents; leftover cents go to the first people so the shares add up exactly.
function sharesFor(amount, ids) {
  const cents = Math.round(amount * 100), base = Math.floor(cents / ids.length), extra = cents - base * ids.length;
  const shares = {};
  ids.forEach((id, i) => { shares[id] = (base + (i < extra ? 1 : 0)) / 100; });
  return shares;
}
// Positive balance = the group owes this person money; negative = they owe the group.
function tripBalances(tripId) {
  const trip = tripById(tripId), bal = {};
  if (!trip) return bal;
  trip.memberIds.forEach(id => { bal[id] = 0; });
  for (const e of state.tripExpenses) if (e.tripId === tripId) {
    bal[e.paidBy] = (bal[e.paidBy] || 0) + e.amount;
    const shares = sharesFor(e.amount, e.splitAmong);
    for (const id in shares) bal[id] = (bal[id] || 0) - shares[id];
  }
  for (const p of state.tripPayments) if (p.tripId === tripId) {
    bal[p.from] = (bal[p.from] || 0) + p.amount;
    bal[p.to] = (bal[p.to] || 0) - p.amount;
  }
  for (const id in bal) bal[id] = round2(bal[id]);
  return bal;
}
// Fewest payments to settle everyone: repeatedly match the biggest debtor with the biggest creditor.
function settlementPlan(bal) {
  const side = (sign) => Object.entries(bal).filter(([, v]) => sign * v > 0.005).map(([id, v]) => ({ id, v: Math.abs(v) })).sort((a, b) => b.v - a.v);
  const owed = side(1), owing = side(-1), plan = [];
  let i = 0, j = 0;
  while (i < owing.length && j < owed.length) {
    const amount = round2(Math.min(owing[i].v, owed[j].v));
    if (amount > 0.005) plan.push({ from: owing[i].id, to: owed[j].id, amount });
    owing[i].v = round2(owing[i].v - amount); owed[j].v = round2(owed[j].v - amount);
    if (owing[i].v < 0.005) i++;
    if (owed[j].v < 0.005) j++;
  }
  return plan;
}
const tripTotal = (tripId) => round2(state.tripExpenses.filter(e => e.tripId === tripId).reduce((s, e) => s + e.amount, 0));
// My share of every trip expense I'm part of: this is my real spending, used in stats and the transaction list.
const myTripShares = () => state.tripExpenses.filter(e => e.splitAmong.includes(ME)).map(e => ({ e, share: sharesFor(e.amount, e.splitAmong)[ME] }));
function membersWithRecords(tripId) {
  const used = new Set();
  state.tripExpenses.filter(e => e.tripId === tripId).forEach(e => { used.add(e.paidBy); e.splitAmong.forEach(id => used.add(id)); });
  state.tripPayments.filter(p => p.tripId === tripId).forEach(p => { used.add(p.from); used.add(p.to); });
  return used;
}
function personNet(id) {
  return round2(state.debts.filter(d => d.personId === id).reduce((s, d) => s + debtKinds[d.kind].owesMe * d.amount, 0));
}
function accountInUse(id) {
  return state.transactions.some(t => t.accountId === id) || state.debts.some(d => d.accountId === id)
    || state.transfers.some(t => t.fromId === id || t.toId === id)
    || state.tripExpenses.some(e => e.accountId === id) || state.tripPayments.some(p => p.accountId === id);
}
function fillAccountSelect(select, selected, noneLabel) {
  const options = state.accounts.map(a => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`);
  if (noneLabel) options.unshift(`<option value="">${escapeHtml(noneLabel)}</option>`);
  select.innerHTML = options.join('');
  select.value = selected ?? (noneLabel ? '' : state.accounts[0].id);
}
function closeOnSuccess(dialogId) { $(dialogId).close(); render(); }

/* ---------- rendering ---------- */
function render() {
  document.querySelectorAll('.currency-prefix').forEach(el => { el.textContent = state.currency; });
  $('todayLabel').textContent = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date()).toUpperCase();
  renderHome();
  renderFriends();
  if ($('friendDetailDialog').open) renderFriendDetail();
  if ($('tripDetailDialog').open) renderTripDetail();
}
function renderHome() {
  const tx = state.transactions;
  const total = round2(state.accounts.reduce((s, a) => s + accountBalance(a.id), 0));
  const sumMonth = (type) => tx.filter(t => t.type === type && isThisMonth(t.date)).reduce((s, t) => s + t.amount, 0);
  $('balanceValue').textContent = money(total);
  $('balanceNote').textContent = `Across ${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'}`;
  $('incomeValue').textContent = money(sumMonth('income'));
  const tripMonth = myTripShares().filter(x => isThisMonth(x.e.date)).reduce((s, x) => s + x.share, 0);
  $('expenseValue').textContent = money(sumMonth('expense') + tripMonth);
  renderAccounts(); renderChart(); renderTransactions();
}
function renderAccounts() {
  $('accountList').innerHTML = state.accounts.map(a => {
    const bal = accountBalance(a.id);
    return `<button class="account-card" data-account="${escapeHtml(a.id)}">
      <span class="account-top"><span class="account-icon ${a.type}">${accountTypes[a.type].icon}</span><small>${accountTypes[a.type].label}</small></span>
      <span class="account-name">${escapeHtml(a.name)}</span>
      <strong class="${bal < 0 ? 'negative' : ''}">${money(bal)}</strong></button>`;
  }).join('');
  const untouched = !state.transactions.length && !state.debts.length && state.accounts.every(a => a.opening === 0);
  $('accountHint').hidden = !untouched;
}
function renderChart() {
  const period = $('periodSelect').value;
  const inPeriod = (date) => period === 'all' || isThisMonth(date);
  const spending = state.transactions.filter(t => t.type === 'expense' && inPeriod(t.date)).map(t => ({ category: t.category, amount: t.amount }))
    .concat(myTripShares().filter(x => inPeriod(x.e.date)).map(x => ({ category: x.e.category, amount: x.share })));
  const total = spending.reduce((s, t) => s + t.amount, 0);
  $('periodTotal').textContent = money(total);
  const grouped = {};
  spending.forEach(t => grouped[t.category] = (grouped[t.category] || 0) + t.amount);
  const entries = Object.entries(grouped).sort((a, b) => b[1] - a[1]);
  $('categoryChart').innerHTML = entries.length ? entries.map(([name, value], i) => `
    <div class="bar-row"><div class="bar-label"><span>${escapeHtml(name)}</span><strong>${money(value)}</strong></div>
    <div class="bar-track"><div class="bar-fill" style="width:${Math.max(2, value / total * 100)}%;background:${palette[i % palette.length]}"></div></div></div>`).join('')
    : '<div class="empty-chart">Add an expense to see your spending breakdown.</div>';
}
function renderTransactions() {
  const filter = $('filterSelect').value;
  const query = $('searchInput').value.trim().toLowerCase();
  const accName = (id) => accountById(id)?.name || '—';
  const items = [];
  if (filter !== 'transfer') state.transactions.filter(t => filter === 'all' || t.type === filter).forEach(t => items.push({
    kind: 'tx', t, date: t.date, createdAt: t.createdAt,
    text: [t.description, t.category, t.note, accName(t.accountId), t.type, t.amount.toFixed(2)].join(' ')
  }));
  if (filter === 'all' || filter === 'transfer') state.transfers.forEach(t => items.push({
    kind: 'transfer', t, date: t.date, createdAt: t.createdAt,
    text: ['transfer', accName(t.fromId), accName(t.toId), t.note, t.amount.toFixed(2)].join(' ')
  }));
  if (filter === 'all' || filter === 'expense') myTripShares().forEach(({ e, share }) => items.push({
    kind: 'trip', t: e, share, date: e.date, createdAt: e.createdAt,
    text: ['trip', e.description, e.category, tripById(e.tripId)?.name, memberName(e.paidBy), share.toFixed(2), e.amount.toFixed(2)].join(' ')
  }));
  const shown = items.filter(i => !query || i.text.toLowerCase().includes(query)).sort(byNewest);
  if (!shown.length) {
    $('transactionList').innerHTML = query
      ? `<div class="empty-state"><div class="empty-icon">⌕</div><strong>No matches</strong><span>Nothing found for “${escapeHtml($('searchInput').value.trim())}”.</span></div>`
      : '<div class="empty-state"><div class="empty-icon">↗</div><strong>No transactions yet</strong><span>Your income and expenses will appear here.</span></div>';
    return;
  }
  $('transactionList').innerHTML = shown.map(({ kind, t, share }) => kind === 'trip' ? `
    <div class="transaction-row">
      <div class="transaction-symbol trip">✈</div>
      <div class="transaction-main"><strong>${escapeHtml(t.description)}</strong><span>${escapeHtml(t.category)} · ${escapeHtml(tripById(t.tripId)?.name || 'Trip')} · ${escapeHtml(memberName(t.paidBy))} paid · ${shortDate(t.date)}</span><small>Your share of ${money(t.amount)}</small></div>
      <div class="transaction-amount expense">−${money(share)}</div>
      <div class="row-actions"><button data-open-trip="${escapeHtml(t.tripId)}" aria-label="Open trip" title="Open trip">›</button></div>
    </div>` : kind === 'transfer' ? `
    <div class="transaction-row">
      <div class="transaction-symbol transfer">⇄</div>
      <div class="transaction-main"><strong>${escapeHtml(accName(t.fromId))} → ${escapeHtml(accName(t.toId))}</strong><span>Transfer · ${shortDate(t.date)}</span>${t.note ? `<small>${escapeHtml(t.note)}</small>` : ''}</div>
      <div class="transaction-amount transfer">${money(t.amount)}</div>
      <div class="row-actions"><button data-edit-transfer="${escapeHtml(t.id)}" aria-label="Edit transfer" title="Edit">✎</button><button data-delete-transfer="${escapeHtml(t.id)}" aria-label="Delete transfer" title="Delete">×</button></div>
    </div>` : `
    <div class="transaction-row">
      <div class="transaction-symbol ${t.type}">${t.type === 'income' ? '↙' : '↗'}</div>
      <div class="transaction-main"><strong>${escapeHtml(t.description)}</strong><span>${escapeHtml(t.category)} · ${escapeHtml(accountById(t.accountId)?.name || '—')} · ${shortDate(t.date)}</span>${t.note ? `<small>${escapeHtml(t.note)}</small>` : ''}</div>
      <div class="transaction-amount ${t.type}">${t.type === 'income' ? '+' : '−'}${money(t.amount)}</div>
      <div class="row-actions"><button data-edit="${escapeHtml(t.id)}" aria-label="Edit ${escapeHtml(t.description)}" title="Edit">✎</button><button data-delete="${escapeHtml(t.id)}" aria-label="Delete ${escapeHtml(t.description)}" title="Delete">×</button></div>
    </div>`).join('');
}
function renderFriends() {
  const people = activePeople();
  let owedToMe = 0, iOwe = 0;
  people.forEach(p => { const n = personNet(p.id); if (n > 0) owedToMe += n; else iOwe -= n; });
  state.trips.forEach(t => { const n = tripBalances(t.id)[ME] || 0; if (n > 0) owedToMe += n; else iOwe -= n; });
  owedToMe = round2(owedToMe); iOwe = round2(iOwe);
  renderTrips();
  const net = round2(owedToMe - iOwe);
  $('owedToMeValue').textContent = money(owedToMe);
  $('iOweValue').textContent = money(iOwe);
  $('netFriendsValue').textContent = `${net < 0 ? '−' : ''}${money(Math.abs(net))}`;
  $('friendsNote').textContent = isZero(owedToMe) && isZero(iOwe) ? "You're all settled up" : net >= 0 ? 'Overall, friends owe you' : 'Overall, you owe friends';
  $('friendList').innerHTML = people.length ? people.map(p => {
    const n = personNet(p.id);
    const openTrips = state.trips.filter(t => !isZero(tripBalances(t.id)[p.id] || 0)).map(t => t.name);
    const tripNote = openTrips.length ? ` · open balance in ${openTrips.length === 1 ? escapeHtml(openTrips[0]) : `${openTrips.length} trips`}` : '';
    const status = (isZero(n) ? (openTrips.length ? 'No personal debts' : '<span class="settled">Settled up</span>') : n > 0 ? 'Owes you' : 'You owe') + tripNote;
    return `<button class="transaction-row friend-row" data-friend="${escapeHtml(p.id)}">
      <div class="avatar">${escapeHtml(p.name.trim().charAt(0).toUpperCase() || '?')}</div>
      <div class="transaction-main"><strong>${escapeHtml(p.name)}</strong><span>${status}</span></div>
      <div class="transaction-amount ${isZero(n) ? 'neutral' : n > 0 ? 'income' : 'expense'}">${isZero(n) ? '' : money(Math.abs(n))}</div>
      <span class="chevron" aria-hidden="true">›</span></button>`;
  }).join('')
    : '<div class="empty-state"><div class="empty-icon">⇄</div><strong>No friends yet</strong><span>Add a friend to track money you lend or borrow.</span></div>';
}

/* ---------- views ---------- */
function showView(view) {
  $('homeView').hidden = view !== 'home';
  $('friendsView').hidden = view !== 'friends';
  document.querySelectorAll('.view-tab').forEach(b => {
    const on = b.dataset.view === view;
    b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on));
  });
  try { sessionStorage.setItem('pf-view', view); } catch {}
  window.scrollTo({ top: 0 });
}

/* ---------- transactions ---------- */
function setType(type) {
  activeType = type;
  document.querySelectorAll('#txTypeSwitch .type-option').forEach(b => b.classList.toggle('active', b.dataset.type === type));
  const current = $('categoryInput').value;
  $('categoryInput').innerHTML = categories[type].map(c => `<option>${escapeHtml(c)}</option>`).join('');
  if (categories[type].includes(current)) $('categoryInput').value = current;
  $('accountLabelText').textContent = type === 'income' ? 'Received in' : 'Paid from';
}
function openTransaction(type = 'expense', transaction = null) {
  $('transactionForm').reset(); $('editId').value = transaction?.id || '';
  $('categoryInput').innerHTML = '';
  setType(transaction?.type || type);
  $('dialogTitle').textContent = transaction ? 'Edit transaction' : 'Add transaction';
  $('dialogEyebrow').textContent = transaction ? 'EDIT RECORD' : 'NEW RECORD';
  $('amountInput').value = transaction?.amount ?? '';
  $('descriptionInput').value = transaction?.description ?? '';
  const cats = categories[activeType];
  $('categoryInput').value = transaction && cats.includes(transaction.category) ? transaction.category : cats[0];
  fillAccountSelect($('accountInput'), transaction?.accountId && accountById(transaction.accountId) ? transaction.accountId : undefined);
  $('dateInput').value = transaction?.date ?? dateOnly();
  $('noteInput').value = transaction?.note ?? '';
  $('transactionDialog').showModal();
}
function saveTransaction(event) {
  event.preventDefault();
  const amount = Number($('amountInput').value), description = $('descriptionInput').value.trim();
  if (!positive(amount) || !description) return showToast('Enter a valid amount and description.');
  const id = $('editId').value;
  const item = {
    id: id || newId(), type: activeType, amount: round2(amount), description, category: $('categoryInput').value,
    accountId: $('accountInput').value, date: validDate($('dateInput').value), note: $('noteInput').value.trim(), createdAt: Date.now()
  };
  if (id) state.transactions = state.transactions.map(t => t.id === id ? { ...item, createdAt: t.createdAt } : t);
  else state.transactions.push(item);
  const saved = persist(); closeOnSuccess('transactionDialog');
  if (saved) showToast(id ? 'Transaction updated' : 'Transaction saved');
}

/* ---------- accounts ---------- */
function openAccount(account = null) {
  $('accountForm').reset();
  $('editAccountId').value = account?.id || '';
  $('accountDialogTitle').textContent = account ? 'Edit account' : 'Add account';
  $('accountNameInput').value = account?.name ?? '';
  $('accountTypeInput').value = account?.type ?? 'bank';
  $('accountBalanceInput').value = account ? accountBalance(account.id).toFixed(2) : '';
  $('deleteAccountBtn').hidden = !account;
  $('accountDialog').showModal();
}
function saveAccount(event) {
  event.preventDefault();
  const name = $('accountNameInput').value.trim();
  const raw = $('accountBalanceInput').value;
  const target = raw === '' ? 0 : Number(raw);
  if (!name || !Number.isFinite(target)) return showToast('Enter a name and a valid balance.');
  const id = $('editAccountId').value, existing = accountById(id);
  // The balance is the starting amount plus every record, so shift the starting amount
  // by the difference: the account then shows exactly what was typed and no record changes.
  const diff = existing ? round2(target - accountBalance(id)) : 0;
  const item = { id: id || newId(), name, type: $('accountTypeInput').value, opening: existing ? round2(existing.opening + diff) : round2(target) };
  if (existing) state.accounts = state.accounts.map(a => a.id === id ? item : a);
  else state.accounts.push(item);
  const saved = persist(); closeOnSuccess('accountDialog');
  if (saved) showToast(!existing ? 'Account added' : isZero(diff) ? 'Account updated' : `${name} is now ${money(target)}`);
}
function deleteAccount() {
  const id = $('editAccountId').value;
  if (state.accounts.length <= 1) return showToast('You need at least one account.');
  if (accountInUse(id)) return showToast('This account has records. Delete or move them first.');
  if (!confirm('Delete this account?')) return;
  state.accounts = state.accounts.filter(a => a.id !== id);
  const saved = persist(); closeOnSuccess('accountDialog');
  if (saved) showToast('Account deleted');
}

/* ---------- transfers ---------- */
function openTransfer(transfer = null) {
  if (state.accounts.length < 2) return showToast('Add a second account first.');
  $('transferForm').reset();
  $('editTransferId').value = transfer?.id || '';
  $('transferTitle').textContent = transfer ? 'Edit transfer' : 'Transfer';
  fillAccountSelect($('transferFromInput'), transfer?.fromId);
  fillAccountSelect($('transferToInput'), transfer?.toId ?? state.accounts[1].id);
  $('transferAmountInput').value = transfer?.amount ?? '';
  $('transferDateInput').value = transfer?.date ?? dateOnly();
  $('transferNoteInput').value = transfer?.note ?? '';
  $('transferDialog').showModal();
}
// Keep "From" and "To" different: when one is changed to match the other, move the other.
function keepTransferAccountsApart(changed, other) {
  if (changed.value !== other.value) return;
  other.value = state.accounts.find(a => a.id !== changed.value).id;
}
function saveTransfer(event) {
  event.preventDefault();
  const amount = Number($('transferAmountInput').value);
  const fromId = $('transferFromInput').value, toId = $('transferToInput').value;
  if (!positive(amount)) return showToast('Enter a valid amount.');
  if (fromId === toId) return showToast('Pick two different accounts.');
  const id = $('editTransferId').value;
  const item = { id: id || newId(), fromId, toId, amount: round2(amount), date: validDate($('transferDateInput').value), note: $('transferNoteInput').value.trim(), createdAt: Date.now() };
  if (id) state.transfers = state.transfers.map(t => t.id === id ? { ...item, createdAt: t.createdAt } : t);
  else state.transfers.push(item);
  const saved = persist(); closeOnSuccess('transferDialog');
  if (saved) showToast(id ? 'Transfer updated' : 'Transfer saved');
}

/* ---------- friends ---------- */
function saveFriend(event) {
  event.preventDefault();
  const name = $('friendNameInput').value.trim();
  if (!name) return showToast('Enter a name.');
  if (activePeople().some(p => p.name.toLowerCase() === name.toLowerCase())) return showToast(`${name} is already in your friends.`);
  const archived = state.people.find(p => p.archived && p.name.toLowerCase() === name.toLowerCase());
  if (archived) archived.archived = false;
  else state.people.push({ id: newId(), name, archived: false, createdAt: Date.now() });
  const saved = persist(); closeOnSuccess('friendDialog');
  if (saved) showToast(`${name} added`);
}
function openFriendDetail(id) {
  currentFriendId = id;
  renderFriendDetail();
  if (!$('friendDetailDialog').open) $('friendDetailDialog').showModal();
}
function renderFriendDetail() {
  const p = personById(currentFriendId);
  if (!p) return;
  const n = personNet(p.id);
  $('friendDetailName').textContent = p.name;
  $('friendDetailStatus').innerHTML = isZero(n) ? 'You and <strong></strong> are settled up.'
    : n > 0 ? `<strong></strong> owes you <span class="income">${money(n)}</span>`
    : `You owe <strong></strong> <span class="expense">${money(-n)}</span>`;
  $('friendDetailStatus').querySelector('strong').textContent = p.name;
  $('friendSettleBtn').disabled = isZero(n);
  $('friendClearBtn').hidden = !(isZero(n) && state.debts.some(d => d.personId === p.id));
  const history = state.debts.filter(d => d.personId === p.id).sort(byNewest);
  $('friendHistory').innerHTML = history.length ? history.map(d => {
    const k = debtKinds[d.kind];
    const meta = [d.description, shortDate(d.date), d.accountId ? accountById(d.accountId)?.name : ''].filter(Boolean).map(escapeHtml).join(' · ');
    const settle = d.kind === 'paid_me' || d.kind === 'paid_them';
    return `<div class="transaction-row">
      <div class="transaction-symbol ${k.account > 0 ? 'income' : 'expense'}">${settle ? '✓' : k.account > 0 ? '↙' : '↗'}</div>
      <div class="transaction-main"><strong>${escapeHtml(k.text(p.name))}</strong><span>${meta}</span></div>
      <div class="transaction-amount">${money(d.amount)}</div>
      <div class="row-actions"><button type="button" data-delete-debt="${escapeHtml(d.id)}" aria-label="Delete record" title="Delete">×</button></div></div>`;
  }).join('') : '<div class="empty-chart">No records yet. Add what they owe you or what you owe them.</div>';
}
function removeFriend() {
  const p = personById(currentFriendId);
  if (!p) return;
  if (!isZero(personNet(p.id))) return showToast('Settle up before removing this friend.');
  if (state.trips.some(t => !isZero(tripBalances(t.id)[p.id] || 0))) return showToast(`${p.name} still has an open balance in a trip.`);
  if (!confirm(`Remove ${p.name} from your friends?`)) return;
  p.archived = true;
  const saved = persist(); closeOnSuccess('friendDetailDialog');
  if (saved) showToast(`${p.name} removed`);
}
function setDebtKind(kind) {
  debtKind = kind;
  document.querySelectorAll('#debtKindSwitch .type-option').forEach(b => b.classList.toggle('active', b.dataset.kind === kind));
  $('debtAccountLabelText').textContent = kind === 'lent' ? 'Paid from' : 'Received in';
}
function openDebt(personId) {
  const people = activePeople();
  if (!people.length) return showToast('Add a friend first.');
  $('debtForm').reset();
  $('debtPersonInput').innerHTML = people.map(p => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)}</option>`).join('');
  $('debtPersonInput').value = personId && personById(personId) ? personId : people[0].id;
  setDebtKind('lent');
  $('debtDateInput').value = dateOnly();
  fillAccountSelect($('debtAccountInput'), '', "Don't change my balance");
  $('debtDialog').showModal();
}
function saveDebt(event) {
  event.preventDefault();
  const amount = Number($('debtAmountInput').value);
  if (!positive(amount)) return showToast('Enter a valid amount.');
  state.debts.push({
    id: newId(), personId: $('debtPersonInput').value, kind: debtKind, amount: round2(amount),
    description: $('debtDescriptionInput').value.trim(), date: validDate($('debtDateInput').value),
    accountId: $('debtAccountInput').value, createdAt: Date.now()
  });
  const saved = persist(); closeOnSuccess('debtDialog');
  if ($('friendDetailDialog').open) renderFriendDetail();
  if (saved) showToast('Record saved');
}
function openSettle() {
  const p = personById(currentFriendId);
  if (!p) return;
  const n = personNet(p.id);
  if (isZero(n)) return;
  $('settleForm').reset();
  $('settleTitle').textContent = n > 0 ? `${p.name} pays you` : `You pay ${p.name}`;
  $('settleSummary').textContent = n > 0 ? `${p.name} owes you ${money(n)}. Enter how much they paid back.` : `You owe ${p.name} ${money(-n)}. Enter how much you paid back.`;
  $('settleAmountInput').value = Math.abs(n).toFixed(2);
  $('settleDateInput').value = dateOnly();
  $('settleAccountLabelText').textContent = n > 0 ? 'Received in' : 'Paid from';
  fillAccountSelect($('settleAccountInput'), undefined, "Don't change my balance");
  $('settleAccountInput').value = state.accounts[0].id;
  $('settleDialog').showModal();
}
function saveSettle(event) {
  event.preventDefault();
  const p = personById(currentFriendId);
  const amount = Number($('settleAmountInput').value);
  if (!p || !positive(amount)) return showToast('Enter a valid amount.');
  const n = personNet(p.id);
  state.debts.push({
    id: newId(), personId: p.id, kind: n > 0 ? 'paid_me' : 'paid_them', amount: round2(amount), description: 'Settle up',
    date: validDate($('settleDateInput').value), accountId: $('settleAccountInput').value, createdAt: Date.now()
  });
  const saved = persist(); closeOnSuccess('settleDialog');
  renderFriendDetail();
  if (saved) showToast(isZero(personNet(p.id)) ? `All settled with ${p.name}` : 'Payment recorded');
}
function openSplit() {
  const people = activePeople();
  if (!people.length) return showToast('Add a friend first.');
  $('splitForm').reset();
  $('splitCategoryInput').innerHTML = categories.expense.map(c => `<option>${escapeHtml(c)}</option>`).join('');
  fillAccountSelect($('splitAccountInput'));
  $('splitDateInput').value = dateOnly();
  $('splitFriends').innerHTML = people.map(p => `<label class="check-row"><input type="checkbox" value="${escapeHtml(p.id)}" /><span>${escapeHtml(p.name)}</span></label>`).join('');
  updateSplitPreview();
  $('splitDialog').showModal();
}
function splitShares() {
  const total = Number($('splitAmountInput').value);
  const ids = [...$('splitFriends').querySelectorAll('input:checked')].map(i => i.value);
  if (!positive(total) || !ids.length) return null;
  const share = round2(total / (ids.length + 1));
  return { total: round2(total), ids, share, mine: round2(total - share * ids.length) };
}
function updateSplitPreview() {
  const s = splitShares();
  $('splitPreview').textContent = s ? `Each person pays ${money(s.share)}. Your share ${money(s.mine)} is saved as an expense, and each friend will owe you ${money(s.share)}.` : 'Enter the total and pick at least one friend.';
}
function saveSplit(event) {
  event.preventDefault();
  const s = splitShares();
  const description = $('splitDescriptionInput').value.trim();
  if (!s || !description) return showToast('Enter the total, a description and at least one friend.');
  const date = validDate($('splitDateInput').value), accountId = $('splitAccountInput').value, now = Date.now();
  const names = s.ids.map(id => personById(id)?.name).filter(Boolean);
  if (s.mine > 0) state.transactions.push({
    id: newId(), type: 'expense', amount: s.mine, description, category: $('splitCategoryInput').value, accountId, date,
    note: `My share · split with ${names.join(', ')} · total ${money(s.total)}`, createdAt: now
  });
  s.ids.forEach(personId => state.debts.push({ id: newId(), personId, kind: 'lent', amount: s.share, description: `Split: ${description}`, date, accountId, createdAt: now }));
  const saved = persist(); closeOnSuccess('splitDialog');
  if (saved) showToast('Bill split saved');
}

/* ---------- trips ---------- */
const balanceClass = (v) => (isZero(v) ? 'neutral' : v > 0 ? 'income' : 'expense');
const initial = (name) => escapeHtml(name.trim().charAt(0).toUpperCase() || '?');
function tripMemberOrder(trip) {
  return [ME, ...trip.memberIds.filter(id => id !== ME).sort((a, b) => memberName(a).localeCompare(memberName(b)))];
}
function memberOptions(trip) {
  return tripMemberOrder(trip).map(id => `<option value="${escapeHtml(id)}">${escapeHtml(memberName(id))}</option>`).join('');
}
function renderTrips() {
  const trips = [...state.trips].sort((a, b) => b.createdAt - a.createdAt);
  $('tripList').innerHTML = trips.length ? trips.map(t => {
    const mine = tripBalances(t.id)[ME] || 0;
    const status = isZero(mine) ? 'Settled up' : mine > 0 ? 'You get back' : 'You owe';
    return `<button class="transaction-row friend-row" data-trip="${escapeHtml(t.id)}">
      <div class="avatar trip-avatar">✈</div>
      <div class="transaction-main"><strong>${escapeHtml(t.name)}</strong><span>${t.memberIds.length} people · ${money(tripTotal(t.id))} spent</span></div>
      <div class="trip-status"><small>${status}</small><span class="transaction-amount ${balanceClass(mine)}">${isZero(mine) ? '' : money(Math.abs(mine))}</span></div>
      <span class="chevron" aria-hidden="true">›</span></button>`;
  }).join('')
    : '<div class="empty-state"><div class="empty-icon">✈</div><strong>No trips yet</strong><span>Create a trip, add friends and log shared expenses.</span></div>';
}
function findOrCreatePerson(name) {
  const lower = name.toLowerCase();
  const existing = state.people.find(p => !p.archived && p.name.toLowerCase() === lower)
    || state.people.find(p => p.archived && p.name.toLowerCase() === lower);
  if (existing) { existing.archived = false; return existing; }
  const person = { id: newId(), name, archived: false, createdAt: Date.now() };
  state.people.push(person);
  return person;
}
function openTrip(trip = null) {
  $('tripForm').reset();
  $('editTripId').value = trip?.id || '';
  $('tripDialogTitle').textContent = trip ? 'Edit trip' : 'New trip';
  $('tripNameInput').value = trip?.name ?? '';
  const locked = trip ? membersWithRecords(trip.id) : new Set();
  const candidates = state.people.filter(p => !p.archived || trip?.memberIds.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name));
  $('tripMembers').innerHTML = '<label class="check-row"><input type="checkbox" checked disabled /><span>You</span></label>'
    + candidates.map(p => `<label class="check-row"><input type="checkbox" value="${escapeHtml(p.id)}" ${trip?.memberIds.includes(p.id) ? 'checked' : ''} ${locked.has(p.id) ? 'disabled' : ''} /><span>${escapeHtml(p.name)}</span></label>`).join('');
  $('tripDialog').showModal();
}
function saveTrip(event) {
  event.preventDefault();
  const name = $('tripNameInput').value.trim();
  if (!name) return showToast('Give the trip a name.');
  const newNames = $('tripNewPeopleInput').value.split(',').map(n => n.trim().slice(0, 40)).filter(Boolean);
  const picked = [...$('tripMembers').querySelectorAll('input[value]:checked')].map(i => i.value);
  const existing = tripById($('editTripId').value);
  const locked = existing ? membersWithRecords(existing.id) : new Set();
  if (!picked.length && !newNames.length && locked.size <= 1) return showToast('Add at least one friend to the trip.');
  const ids = new Set([ME, ...locked, ...picked]);
  newNames.forEach(n => ids.add(findOrCreatePerson(n).id));
  let trip = existing;
  if (trip) { trip.name = name; trip.memberIds = [...ids]; }
  else { trip = { id: newId(), name, memberIds: [...ids], createdAt: Date.now() }; state.trips.push(trip); }
  const saved = persist(); closeOnSuccess('tripDialog');
  if (!existing) openTripDetail(trip.id);
  if (saved) showToast(existing ? 'Trip updated' : 'Trip created');
}
function openTripDetail(id) {
  currentTripId = id;
  renderTripDetail();
  if (!$('tripDetailDialog').open) $('tripDetailDialog').showModal();
}
function renderTripDetail() {
  const trip = tripById(currentTripId);
  if (!trip) return;
  const bal = tripBalances(trip.id);
  const expenses = state.tripExpenses.filter(e => e.tripId === trip.id);
  const myShare = round2(expenses.reduce((s, e) => s + (sharesFor(e.amount, e.splitAmong)[ME] || 0), 0));
  $('tripDetailName').textContent = trip.name;
  $('tripDetailMeta').innerHTML = `<div><small>Total spent</small><strong>${money(tripTotal(trip.id))}</strong></div><div><small>Your share</small><strong>${money(myShare)}</strong></div><div><small>People</small><strong>${trip.memberIds.length}</strong></div>`;

  $('tripBalances').innerHTML = tripMemberOrder(trip).map(id => {
    const v = bal[id] || 0, me = id === ME;
    const text = isZero(v) ? 'settled up' : v > 0 ? `${me ? 'get' : 'gets'} back ${money(v)}` : `${me ? 'owe' : 'owes'} ${money(-v)}`;
    return `<div class="balance-row"><span class="avatar small">${initial(memberName(id))}</span><span class="balance-name">${escapeHtml(memberName(id))}</span><span class="${balanceClass(v)}">${text}</span></div>`;
  }).join('');

  const plan = settlementPlan(bal);
  $('tripPlan').innerHTML = plan.length ? plan.map(p => `<div class="plan-row">
      <span>${p.from === ME ? `<strong>You</strong> pay <strong>${escapeHtml(memberName(p.to))}</strong>` : `<strong>${escapeHtml(memberName(p.from))}</strong> pays <strong>${escapeHtml(memberObject(p.to))}</strong>`}</span>
      <span class="plan-amount">${money(p.amount)}</span>
      <button type="button" class="small-add" data-pay-from="${escapeHtml(p.from)}" data-pay-to="${escapeHtml(p.to)}" data-pay-amount="${p.amount}">Record</button></div>`).join('')
    : `<div class="empty-chart">${expenses.length ? 'Everyone is settled up.' : 'Add an expense to see who owes whom.'}</div>`;

  const activity = [
    ...expenses.map(e => ({ kind: 'expense', item: e, date: e.date, createdAt: e.createdAt })),
    ...state.tripPayments.filter(p => p.tripId === trip.id).map(p => ({ kind: 'payment', item: p, date: p.date, createdAt: p.createdAt }))
  ].sort(byNewest);
  $('tripActivity').innerHTML = activity.length ? activity.map(({ kind, item }) => {
    if (kind === 'payment') {
      const meta = ['Payment', shortDate(item.date), item.accountId ? accountById(item.accountId)?.name : ''].filter(Boolean).map(escapeHtml).join(' · ');
      return `<div class="transaction-row"><div class="transaction-symbol income">✓</div>
        <div class="transaction-main"><strong>${escapeHtml(memberName(item.from))} paid ${escapeHtml(memberObject(item.to))}</strong><span>${meta}</span></div>
        <div class="transaction-amount">${money(item.amount)}</div>
        <div class="row-actions"><button type="button" data-delete-trip-payment="${escapeHtml(item.id)}" aria-label="Delete payment" title="Delete">×</button></div></div>`;
    }
    const mine = item.splitAmong.includes(ME) ? sharesFor(item.amount, item.splitAmong)[ME] : 0;
    return `<div class="transaction-row"><div class="transaction-symbol trip">✈</div>
      <div class="transaction-main"><strong>${escapeHtml(item.description)}</strong><span>${escapeHtml(memberName(item.paidBy))} paid · split ${item.splitAmong.length} way${item.splitAmong.length === 1 ? '' : 's'} · ${shortDate(item.date)}</span><small>${mine ? `Your share ${money(mine)}` : 'Not part of your share'}</small></div>
      <div class="transaction-amount">${money(item.amount)}</div>
      <div class="row-actions"><button type="button" data-edit-trip-expense="${escapeHtml(item.id)}" aria-label="Edit expense" title="Edit">✎</button><button type="button" data-delete-trip-expense="${escapeHtml(item.id)}" aria-label="Delete expense" title="Delete">×</button></div></div>`;
  }).join('') : '<div class="empty-chart">No expenses yet.</div>';
}
async function deleteTrip() {
  const trip = tripById(currentTripId);
  if (!trip) return;
  const effects = mergeEffects([
    ...state.tripExpenses.filter(e => e.tripId === trip.id).map(effectsOf.tripExpense),
    ...state.tripPayments.filter(p => p.tripId === trip.id).map(effectsOf.tripPayment)
  ]);
  await confirmDelete({
    title: `Delete "${trip.name}"?`, message: 'All its expenses and payments will be removed.', effects, what: 'Trip',
    afterRemove: () => $('tripDetailDialog').close(),
    remove: () => {
      state.trips = state.trips.filter(t => t.id !== trip.id);
      state.tripExpenses = state.tripExpenses.filter(e => e.tripId !== trip.id);
      state.tripPayments = state.tripPayments.filter(p => p.tripId !== trip.id);
    }
  });
}
function openTripExpense(expense = null) {
  const trip = tripById(currentTripId);
  if (!trip) return;
  $('tripExpenseForm').reset();
  $('editTripExpenseId').value = expense?.id || '';
  $('tripExpenseTitle').textContent = expense ? 'Edit expense' : 'Add expense';
  $('tripExpenseAmountInput').value = expense?.amount ?? '';
  $('tripExpenseDescriptionInput').value = expense?.description ?? '';
  $('tripExpensePaidByInput').innerHTML = memberOptions(trip);
  $('tripExpensePaidByInput').value = expense?.paidBy ?? ME;
  $('tripExpenseDateInput').value = expense?.date ?? dateOnly();
  $('tripExpenseCategoryInput').innerHTML = categories.expense.map(c => `<option>${escapeHtml(c)}</option>`).join('');
  $('tripExpenseCategoryInput').value = expense?.category ?? 'Travel';
  fillAccountSelect($('tripExpenseAccountInput'), expense ? expense.accountId : state.accounts[0].id, "Don't change my balance");
  $('tripExpenseSplit').innerHTML = tripMemberOrder(trip).map(id => `<label class="check-row"><input type="checkbox" value="${escapeHtml(id)}" ${!expense || expense.splitAmong.includes(id) ? 'checked' : ''} /><span>${escapeHtml(memberName(id))}</span></label>`).join('');
  updateTripExpenseForm();
  $('tripExpenseDialog').showModal();
}
function tripExpenseSplitIds() {
  return [...$('tripExpenseSplit').querySelectorAll('input:checked')].map(i => i.value);
}
function updateTripExpenseForm() {
  const paidBy = $('tripExpensePaidByInput').value;
  $('tripExpenseAccountLabel').hidden = paidBy !== ME;
  const amount = Number($('tripExpenseAmountInput').value), ids = tripExpenseSplitIds();
  if (!positive(amount) || !ids.length) { $('tripExpensePreview').textContent = 'Enter the total and pick who shares it.'; return; }
  const shares = sharesFor(amount, ids);
  const payer = paidBy === ME ? 'You paid' : `${memberName(paidBy)} paid`;
  const mine = ids.includes(ME) ? ` Your share: ${money(shares[ME])}.` : ' You are not sharing this one.';
  $('tripExpensePreview').textContent = `${payer} ${money(amount)}, split ${ids.length} way${ids.length === 1 ? '' : 's'}: ${money(shares[ids[ids.length - 1]])} each.${mine}`;
}
function saveTripExpense(event) {
  event.preventDefault();
  const trip = tripById(currentTripId);
  const amount = Number($('tripExpenseAmountInput').value), description = $('tripExpenseDescriptionInput').value.trim();
  const splitAmong = tripExpenseSplitIds(), paidBy = $('tripExpensePaidByInput').value;
  if (!trip || !positive(amount) || !description) return showToast('Enter the total and a description.');
  if (!splitAmong.length) return showToast('Pick at least one person to share it.');
  const id = $('editTripExpenseId').value;
  const item = {
    id: id || newId(), tripId: trip.id, description, amount: round2(amount), category: $('tripExpenseCategoryInput').value, paidBy,
    accountId: paidBy === ME ? $('tripExpenseAccountInput').value : '', splitAmong, date: validDate($('tripExpenseDateInput').value), createdAt: Date.now()
  };
  if (id) state.tripExpenses = state.tripExpenses.map(e => e.id === id ? { ...item, createdAt: e.createdAt } : e);
  else state.tripExpenses.push(item);
  const saved = persist(); closeOnSuccess('tripExpenseDialog');
  if (saved) showToast(id ? 'Expense updated' : 'Expense added');
}
function openTripPayment(from, to, amount) {
  const trip = tripById(currentTripId);
  if (!trip) return;
  $('tripPaymentForm').reset();
  $('tripPayFromInput').innerHTML = memberOptions(trip);
  $('tripPayToInput').innerHTML = memberOptions(trip);
  $('tripPayFromInput').value = from; $('tripPayToInput').value = to;
  $('tripPayAmountInput').value = amount.toFixed(2);
  $('tripPayDateInput').value = dateOnly();
  fillAccountSelect($('tripPayAccountInput'), state.accounts[0].id, "Don't change my balance");
  updateTripPaymentForm();
  $('tripPaymentDialog').showModal();
}
function updateTripPaymentForm() {
  const from = $('tripPayFromInput').value, to = $('tripPayToInput').value;
  $('tripPayAccountLabel').hidden = from !== ME && to !== ME;
  $('tripPayAccountLabelText').textContent = from === ME ? 'Paid from' : 'Received in';
}
function saveTripPayment(event) {
  event.preventDefault();
  const trip = tripById(currentTripId);
  const from = $('tripPayFromInput').value, to = $('tripPayToInput').value, amount = Number($('tripPayAmountInput').value);
  if (!trip || !positive(amount)) return showToast('Enter a valid amount.');
  if (from === to) return showToast('Pick two different people.');
  state.tripPayments.push({
    id: newId(), tripId: trip.id, from, to, amount: round2(amount),
    accountId: from === ME || to === ME ? $('tripPayAccountInput').value : '', date: validDate($('tripPayDateInput').value), createdAt: Date.now()
  });
  const saved = persist(); closeOnSuccess('tripPaymentDialog');
  if (saved) showToast(settlementPlan(tripBalances(trip.id)).length ? 'Payment recorded' : 'Everyone is settled up');
}

/* ---------- backup ---------- */
async function exportBackup() {
  const name = `pocket-finance-backup-${dateOnly()}.json`;
  const backup = { app: 'pocket-finance', version: 2, exportedAt: new Date().toISOString(), ...state, lastBackupAt: Date.now() };
  const file = new File([JSON.stringify(backup, null, 2)], name, { type: 'application/json' });
  const markDone = () => { state.lastBackupAt = Date.now(); persist(); renderLastBackup(); };
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Pocket Finance backup' }); markDone(); return showToast('Backup saved'); }
    catch (err) { if (err?.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  markDone(); showToast('Backup downloaded');
}
async function importBackup(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  let next;
  try {
    const raw = JSON.parse(await file.text());
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.transactions)) throw new Error('Not a backup');
    next = normalizeState(raw);
  } catch { return showToast("That file isn't a Pocket Finance backup."); }
  const friends = next.people.filter(p => !p.archived).length;
  if (!confirm(`Replace ALL current data with this backup?\n\n${next.transactions.length} transactions · ${next.accounts.length} accounts · ${friends} friends`)) return;
  state = next;
  const saved = persist(); closeOnSuccess('settingsDialog');
  if (saved) showToast('Backup restored');
}
function renderLastBackup() {
  $('lastBackupText').textContent = state.lastBackupAt
    ? `Last backup: ${new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(state.lastBackupAt))}`
    : 'No backup yet.';
}

/* ---------- wiring ---------- */
function init() {
  state = loadState();
  document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => $(b.dataset.close).close());
  document.querySelectorAll('.view-tab').forEach(b => b.onclick = () => showView(b.dataset.view));

  $('addIncomeBtn').onclick = () => openTransaction('income');
  $('addExpenseBtn').onclick = () => openTransaction('expense');
  $('addTransactionBtn').onclick = () => openTransaction('expense');
  document.querySelectorAll('#txTypeSwitch .type-option').forEach(b => b.onclick = () => setType(b.dataset.type));
  $('transactionForm').onsubmit = saveTransaction;
  $('periodSelect').onchange = renderChart;
  $('filterSelect').onchange = renderTransactions;
  $('transactionList').onclick = (e) => {
    const edit = e.target.closest('[data-edit]'), del = e.target.closest('[data-delete]');
    if (edit) { const t = state.transactions.find(x => x.id === edit.dataset.edit); if (t) openTransaction(t.type, t); }
    const tx = del && state.transactions.find(x => x.id === del.dataset.delete);
    if (tx) confirmDelete({
      title: 'Delete this transaction?', message: `${tx.description} · ${money(tx.amount)}`, effects: effectsOf.transaction(tx), what: 'Transaction',
      remove: () => { state.transactions = state.transactions.filter(x => x.id !== tx.id); }
    });
    const editTr = e.target.closest('[data-edit-transfer]'), delTr = e.target.closest('[data-delete-transfer]');
    if (editTr) { const t = state.transfers.find(x => x.id === editTr.dataset.editTransfer); if (t) openTransfer(t); }
    const tr = delTr && state.transfers.find(x => x.id === delTr.dataset.deleteTransfer);
    if (tr) confirmDelete({
      title: 'Delete this transfer?', message: `${accountById(tr.fromId)?.name} → ${accountById(tr.toId)?.name} · ${money(tr.amount)}`,
      effects: effectsOf.transfer(tr), what: 'Transfer',
      remove: () => { state.transfers = state.transfers.filter(x => x.id !== tr.id); }
    });
  };
  $('searchInput').oninput = renderTransactions;
  $('transactionList').addEventListener('click', (e) => { const b = e.target.closest('[data-open-trip]'); if (b) openTripDetail(b.dataset.openTrip); });

  $('addTripBtn').onclick = () => openTrip();
  $('tripForm').onsubmit = saveTrip;
  $('tripList').onclick = (e) => { const b = e.target.closest('[data-trip]'); if (b) openTripDetail(b.dataset.trip); };
  $('tripAddExpenseBtn').onclick = () => openTripExpense();
  $('tripEditBtn').onclick = () => openTrip(tripById(currentTripId));
  $('tripDeleteBtn').onclick = deleteTrip;
  $('tripPlan').onclick = (e) => { const b = e.target.closest('[data-pay-from]'); if (b) openTripPayment(b.dataset.payFrom, b.dataset.payTo, Number(b.dataset.payAmount)); };
  $('tripActivity').onclick = (e) => {
    const edit = e.target.closest('[data-edit-trip-expense]');
    const delExp = e.target.closest('[data-delete-trip-expense]');
    const delPay = e.target.closest('[data-delete-trip-payment]');
    if (edit) { const x = state.tripExpenses.find(t => t.id === edit.dataset.editTripExpense); if (x) openTripExpense(x); }
    const exp = delExp && state.tripExpenses.find(t => t.id === delExp.dataset.deleteTripExpense);
    if (exp) confirmDelete({
      title: 'Delete this expense?', message: `${exp.description} · ${money(exp.amount)}. Trip balances will be recalculated.`,
      effects: effectsOf.tripExpense(exp), what: 'Expense',
      remove: () => { state.tripExpenses = state.tripExpenses.filter(t => t.id !== exp.id); }
    });
    const pay = delPay && state.tripPayments.find(t => t.id === delPay.dataset.deleteTripPayment);
    if (pay) confirmDelete({
      title: 'Delete this payment?', message: `${memberName(pay.from)} paid ${memberObject(pay.to)} ${money(pay.amount)}. Trip balances will be recalculated.`,
      effects: effectsOf.tripPayment(pay), what: 'Payment',
      remove: () => { state.tripPayments = state.tripPayments.filter(t => t.id !== pay.id); }
    });
  };
  $('tripExpenseForm').onsubmit = saveTripExpense;
  $('tripExpensePaidByInput').onchange = updateTripExpenseForm;
  $('tripExpenseAmountInput').oninput = updateTripExpenseForm;
  $('tripExpenseSplit').onchange = updateTripExpenseForm;
  $('tripPaymentForm').onsubmit = saveTripPayment;
  $('tripPayFromInput').onchange = updateTripPaymentForm;
  $('tripPayToInput').onchange = updateTripPaymentForm;
  $('transferBtn').onclick = () => openTransfer();
  $('transferForm').onsubmit = saveTransfer;
  $('transferFromInput').onchange = () => keepTransferAccountsApart($('transferFromInput'), $('transferToInput'));
  $('transferToInput').onchange = () => keepTransferAccountsApart($('transferToInput'), $('transferFromInput'));

  $('addAccountBtn').onclick = () => openAccount();
  $('accountList').onclick = (e) => { const b = e.target.closest('[data-account]'); if (b) openAccount(accountById(b.dataset.account)); };
  $('accountForm').onsubmit = saveAccount;
  $('deleteAccountBtn').onclick = deleteAccount;

  $('addFriendBtn').onclick = () => { $('friendForm').reset(); $('friendDialog').showModal(); };
  $('friendForm').onsubmit = saveFriend;
  $('friendList').onclick = (e) => { const b = e.target.closest('[data-friend]'); if (b) openFriendDetail(b.dataset.friend); };
  $('friendAddRecordBtn').onclick = () => openDebt(currentFriendId);
  $('friendSettleBtn').onclick = openSettle;
  $('friendRemoveBtn').onclick = removeFriend;
  $('friendHistory').onclick = (e) => {
    const del = e.target.closest('[data-delete-debt]');
    const debt = del && state.debts.find(d => d.id === del.dataset.deleteDebt);
    if (debt) confirmDelete({
      title: 'Delete this record?',
      message: `${debtKinds[debt.kind].text(personById(debt.personId)?.name || 'Friend')} · ${money(debt.amount)}. What this friend owes will change.`,
      effects: effectsOf.debt(debt), what: 'Record',
      remove: () => { state.debts = state.debts.filter(d => d.id !== debt.id); }
    });
  };
  $('friendClearBtn').onclick = () => {
    const p = personById(currentFriendId);
    if (!p || !isZero(personNet(p.id))) return;
    const records = state.debts.filter(d => d.personId === p.id);
    const effects = mergeEffects(records.map(effectsOf.debt));
    // Settled history is cleaned up without touching any account balance.
    if (!confirm(`Clear all ${records.length} settled records with ${p.name}?\n\nYour account balances will not change.`)) return;
    keepBalances('keep', effects);
    state.debts = state.debts.filter(d => d.personId !== p.id);
    if (persist()) showToast(`History with ${p.name} cleared`);
    render();
  };
  $('deleteKeepBtn').onclick = () => $('deleteDialog').close('keep');
  $('deleteUndoBtn').onclick = () => $('deleteDialog').close('undo');
  $('deleteDialog').addEventListener('close', () => {
    const resolve = deleteResolver;
    deleteResolver = null;
    if (resolve) resolve($('deleteDialog').returnValue || null);
  });
  document.querySelectorAll('#debtKindSwitch .type-option').forEach(b => b.onclick = () => setDebtKind(b.dataset.kind));
  $('debtForm').onsubmit = saveDebt;
  $('settleForm').onsubmit = saveSettle;
  $('splitExpenseBtn').onclick = openSplit;
  $('splitForm').onsubmit = saveSplit;
  $('splitAmountInput').oninput = updateSplitPreview;
  $('splitFriends').onchange = updateSplitPreview;

  $('settingsBtn').onclick = () => { $('currencyInputSetting').value = state.currency; renderLastBackup(); $('settingsDialog').showModal(); };
  $('settingsForm').onsubmit = (e) => {
    e.preventDefault(); state.currency = $('currencyInputSetting').value;
    const saved = persist(); closeOnSuccess('settingsDialog');
    if (saved) showToast('Preferences saved');
  };
  $('exportBtn').onclick = exportBackup;
  $('importBtn').onclick = () => $('importFile').click();
  $('importFile').onchange = importBackup;
  $('clearDataBtn').onclick = () => {
    if (!confirm('Permanently delete all accounts, transactions, friends and settings?')) return;
    state = normalizeState(null);
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
    closeOnSuccess('settingsDialog'); showToast('Your local data was deleted');
  };

  let view = 'home';
  try { view = sessionStorage.getItem('pf-view') === 'friends' ? 'friends' : 'home'; } catch {}
  showView(view);
  render();
}
init();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(err => console.error('Service worker registration failed', err)));
}
