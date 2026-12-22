import './style.css';

const STORAGE_KEY = 'pocket-finance-v1';
const categories = {
  expense: ['Food & dining', 'Transport', 'Shopping', 'Bills & utilities', 'Health', 'Entertainment', 'Home', 'Other'],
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
const palette = ['#8b9cf7','#62c6a5','#f2b66d','#dc8da9','#79b7d8','#b49be8','#d5a66e','#9aa8b8'];
const $ = (id) => document.getElementById(id);
const round2 = (v) => Math.round(v * 100) / 100;
const isZero = (v) => Math.abs(v) < 0.005;

let state; // loaded in init(), after every helper below is defined
let activeType = 'expense';
let debtKind = 'lent';
let currentFriendId = null;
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
  return {
    currency: typeof raw?.currency === 'string' && raw.currency ? raw.currency : 'MAD',
    accounts, transactions, transfers, people, debts,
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
  return round2(total);
}
function personNet(id) {
  return round2(state.debts.filter(d => d.personId === id).reduce((s, d) => s + debtKinds[d.kind].owesMe * d.amount, 0));
}
function accountInUse(id) {
  return state.transactions.some(t => t.accountId === id) || state.debts.some(d => d.accountId === id)
    || state.transfers.some(t => t.fromId === id || t.toId === id);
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
}
function renderHome() {
  const tx = state.transactions;
  const total = round2(state.accounts.reduce((s, a) => s + accountBalance(a.id), 0));
  const sumMonth = (type) => tx.filter(t => t.type === type && isThisMonth(t.date)).reduce((s, t) => s + t.amount, 0);
  $('balanceValue').textContent = money(total);
  $('balanceNote').textContent = `Across ${state.accounts.length} account${state.accounts.length === 1 ? '' : 's'}`;
  $('incomeValue').textContent = money(sumMonth('income'));
  $('expenseValue').textContent = money(sumMonth('expense'));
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
  const tx = state.transactions.filter(t => t.type === 'expense' && (period === 'all' || isThisMonth(t.date)));
  const total = tx.reduce((s, t) => s + t.amount, 0);
  $('periodTotal').textContent = money(total);
  const grouped = {};
  tx.forEach(t => grouped[t.category] = (grouped[t.category] || 0) + t.amount);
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
  const shown = items.filter(i => !query || i.text.toLowerCase().includes(query)).sort(byNewest);
  if (!shown.length) {
    $('transactionList').innerHTML = query
      ? `<div class="empty-state"><div class="empty-icon">⌕</div><strong>No matches</strong><span>Nothing found for “${escapeHtml($('searchInput').value.trim())}”.</span></div>`
      : '<div class="empty-state"><div class="empty-icon">↗</div><strong>No transactions yet</strong><span>Your income and expenses will appear here.</span></div>';
    return;
  }
  $('transactionList').innerHTML = shown.map(({ kind, t }) => kind === 'transfer' ? `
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
  const net = round2(owedToMe - iOwe);
  $('owedToMeValue').textContent = money(owedToMe);
  $('iOweValue').textContent = money(iOwe);
  $('netFriendsValue').textContent = `${net < 0 ? '−' : ''}${money(Math.abs(net))}`;
  $('friendsNote').textContent = isZero(owedToMe) && isZero(iOwe) ? "You're all settled up" : net >= 0 ? 'Overall, friends owe you' : 'Overall, you owe friends';
  $('friendList').innerHTML = people.length ? people.map(p => {
    const n = personNet(p.id);
    const status = isZero(n) ? '<span class="settled">Settled up</span>' : n > 0 ? 'Owes you' : 'You owe';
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
  $('accountOpeningInput').value = account ? account.opening : '';
  $('accountCurrentText').hidden = !account;
  if (account) $('accountCurrentText').textContent = `Current balance with all records: ${money(accountBalance(account.id))}`;
  $('deleteAccountBtn').hidden = !account;
  $('accountDialog').showModal();
}
function saveAccount(event) {
  event.preventDefault();
  const name = $('accountNameInput').value.trim();
  const openingRaw = $('accountOpeningInput').value;
  const opening = openingRaw === '' ? 0 : Number(openingRaw);
  if (!name || !Number.isFinite(opening)) return showToast('Enter a name and a valid balance.');
  const id = $('editAccountId').value;
  const item = { id: id || newId(), name, type: $('accountTypeInput').value, opening: round2(opening) };
  if (id) state.accounts = state.accounts.map(a => a.id === id ? item : a);
  else state.accounts.push(item);
  const saved = persist(); closeOnSuccess('accountDialog');
  if (saved) showToast(id ? 'Account updated' : 'Account added');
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
    if (del && confirm('Delete this transaction?')) {
      state.transactions = state.transactions.filter(x => x.id !== del.dataset.delete);
      if (persist()) showToast('Transaction deleted');
      render();
    }
    const editTr = e.target.closest('[data-edit-transfer]'), delTr = e.target.closest('[data-delete-transfer]');
    if (editTr) { const t = state.transfers.find(x => x.id === editTr.dataset.editTransfer); if (t) openTransfer(t); }
    if (delTr && confirm('Delete this transfer?')) {
      state.transfers = state.transfers.filter(x => x.id !== delTr.dataset.deleteTransfer);
      if (persist()) showToast('Transfer deleted');
      render();
    }
  };
  $('searchInput').oninput = renderTransactions;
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
    if (del && confirm('Delete this record?')) {
      state.debts = state.debts.filter(d => d.id !== del.dataset.deleteDebt);
      if (persist()) showToast('Record deleted');
      render(); renderFriendDetail();
    }
  };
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
