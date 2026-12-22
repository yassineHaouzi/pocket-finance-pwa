import './style.css';
const STORAGE_KEY = 'pocket-finance-v1';
const categories = {
  expense: ['Food & dining', 'Transport', 'Shopping', 'Bills & utilities', 'Health', 'Entertainment', 'Home', 'Other'],
  income: ['Salary', 'Freelance', 'Business', 'Investment', 'Gift', 'Other']
};
const palette = ['#8b9cf7','#62c6a5','#f2b66d','#dc8da9','#79b7d8','#b49be8','#d5a66e','#9aa8b8'];
const $ = (id) => document.getElementById(id);
let state = loadState();
let activeType = 'expense';
let toastTimer;

function loadState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return { currency: parsed?.currency || 'MAD', transactions: Array.isArray(parsed?.transactions) ? parsed.transactions : [] };
  } catch { return { currency: 'MAD', transactions: [] }; }
}
function persist() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); return true; }
  catch (err) { console.error('Could not save data', err); showToast('Could not save — browser storage is full or blocked.'); return false; }
}
function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
function money(value) {
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: state.currency, minimumFractionDigits: 2 }).format(value); }
  catch { return `${state.currency} ${Number(value).toFixed(2)}`; }
}
function dateOnly(date = new Date()) {
  const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 10);
}
function isThisMonth(date) {
  const d = new Date(`${date}T12:00:00`), now = new Date();
  return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
}
function escapeHtml(value='') {
  return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function showToast(message) {
  $('toast').textContent = message; $('toast').classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2600);
}
function render() {
  const tx = state.transactions;
  const incomeAll = tx.filter(t=>t.type==='income').reduce((s,t)=>s+t.amount,0);
  const expenseAll = tx.filter(t=>t.type==='expense').reduce((s,t)=>s+t.amount,0);
  const incomeMonth = tx.filter(t=>t.type==='income'&&isThisMonth(t.date)).reduce((s,t)=>s+t.amount,0);
  const expenseMonth = tx.filter(t=>t.type==='expense'&&isThisMonth(t.date)).reduce((s,t)=>s+t.amount,0);
  $('balanceValue').textContent = money(incomeAll-expenseAll);
  $('incomeValue').textContent = money(incomeMonth);
  $('expenseValue').textContent = money(expenseMonth);
  $('todayLabel').textContent = new Intl.DateTimeFormat('en', {weekday:'long',month:'long',day:'numeric'}).format(new Date()).toUpperCase();
  renderChart(); renderTransactions();
}
function renderChart() {
  const period = $('periodSelect').value;
  const tx = state.transactions.filter(t=>t.type==='expense'&&(period==='all'||isThisMonth(t.date)));
  const total = tx.reduce((s,t)=>s+t.amount,0);
  $('periodTotal').textContent = money(total);
  const grouped = {};
  tx.forEach(t=>grouped[t.category]=(grouped[t.category]||0)+t.amount);
  const entries = Object.entries(grouped).sort((a,b)=>b[1]-a[1]);
  $('categoryChart').innerHTML = entries.length ? entries.map(([name,value],i)=>`
    <div class="bar-row"><div class="bar-label"><span>${escapeHtml(name)}</span><strong>${money(value)}</strong></div>
    <div class="bar-track"><div class="bar-fill" style="width:${Math.max(2,value/total*100)}%;background:${palette[i%palette.length]}"></div></div></div>`).join('') : '<div class="empty-chart">Add an expense to see your spending breakdown.</div>';
}
function renderTransactions() {
  const filter = $('filterSelect').value;
  const tx = [...state.transactions].filter(t=>filter==='all'||t.type===filter).sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt-a.createdAt);
  $('transactionList').innerHTML = tx.length ? tx.map(t=>`
    <div class="transaction-row">
      <div class="transaction-symbol ${t.type}">${t.type==='income'?'↙':'↗'}</div>
      <div class="transaction-main"><strong>${escapeHtml(t.description)}</strong><span>${escapeHtml(t.category)} · ${new Intl.DateTimeFormat('en',{month:'short',day:'numeric',year:'numeric'}).format(new Date(`${t.date}T12:00:00`))}</span>${t.note?`<small>${escapeHtml(t.note)}</small>`:''}</div>
      <div class="transaction-amount ${t.type}">${t.type==='income'?'+':'−'}${money(t.amount)}</div>
      <div class="row-actions"><button data-edit="${t.id}" aria-label="Edit ${escapeHtml(t.description)}" title="Edit">✎</button><button data-delete="${t.id}" aria-label="Delete ${escapeHtml(t.description)}" title="Delete">×</button></div>
    </div>`).join('') : '<div class="empty-state"><div class="empty-icon">↗</div><strong>No transactions yet</strong><span>Your income and expenses will appear here.</span></div>';
}
function setType(type) {
  activeType=type;
  document.querySelectorAll('.type-option').forEach(b=>b.classList.toggle('active',b.dataset.type===type));
  $('categoryInput').innerHTML=categories[type].map(c=>`<option>${c}</option>`).join('');
}
function openTransaction(type='expense', transaction=null) {
  $('transactionForm').reset(); $('editId').value=transaction?.id||'';
  setType(transaction?.type||type);
  $('dialogTitle').textContent=transaction?'Edit transaction':'Add transaction';
  $('dialogEyebrow').textContent=transaction?'EDIT RECORD':'NEW RECORD';
  $('currencyPrefix').textContent=state.currency;
  $('amountInput').value=transaction?.amount??'';
  $('descriptionInput').value=transaction?.description??'';
  $('categoryInput').value=transaction?.category??categories[activeType][0];
  $('dateInput').value=transaction?.date??dateOnly();
  $('noteInput').value=transaction?.note??'';
  $('transactionDialog').showModal();
}
function saveTransaction(event) {
  event.preventDefault();
  const amount=Number($('amountInput').value), description=$('descriptionInput').value.trim();
  if(!Number.isFinite(amount)||amount<=0||!description) return showToast('Enter a valid amount and description.');
  const id=$('editId').value;
  const item={id:id||newId(),type:activeType,amount,description,category:$('categoryInput').value,date:$('dateInput').value,note:$('noteInput').value.trim(),createdAt:Date.now()};
  if(id) state.transactions=state.transactions.map(t=>t.id===id?{...item,createdAt:t.createdAt}:t);
  else state.transactions.push(item);
  const saved=persist(); $('transactionDialog').close(); render(); if(saved) showToast(id?'Transaction updated':'Transaction saved');
}
function init() {
  $('addIncomeBtn').onclick=()=>openTransaction('income');
  $('addExpenseBtn').onclick=()=>openTransaction('expense');
  $('addTransactionBtn').onclick=()=>openTransaction('expense');
  $('closeDialog').onclick=()=>$('transactionDialog').close();
  $('closeSettings').onclick=()=>$('settingsDialog').close();
  document.querySelectorAll('.type-option').forEach(b=>b.onclick=()=>setType(b.dataset.type));
  $('transactionForm').onsubmit=saveTransaction;
  $('periodSelect').onchange=renderChart; $('filterSelect').onchange=renderTransactions;
  $('transactionList').onclick=(e)=>{
    const edit=e.target.closest('[data-edit]'), del=e.target.closest('[data-delete]');
    if(edit){const t=state.transactions.find(x=>x.id===edit.dataset.edit);if(t)openTransaction(t.type,t);}
    if(del&&confirm('Delete this transaction?')){state.transactions=state.transactions.filter(x=>x.id!==del.dataset.delete);persist();render();showToast('Transaction deleted');}
  };
  $('settingsBtn').onclick=()=>{$('currencyInputSetting').value=state.currency;$('settingsDialog').showModal();};
  $('settingsForm').onsubmit=(e)=>{e.preventDefault();state.currency=$('currencyInputSetting').value;persist();$('settingsDialog').close();render();showToast('Preferences saved');};
  $('clearDataBtn').onclick=()=>{if(confirm('Permanently delete all transactions and local settings?')){state={currency:'MAD',transactions:[]};try{localStorage.removeItem(STORAGE_KEY);}catch{}$('settingsDialog').close();render();showToast('Your local data was deleted');}};
  render();
}
init();
if ('serviceWorker' in navigator && (location.protocol==='https:'||location.hostname==='localhost')) {
  window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(err=>console.error('Service worker registration failed',err)));
}
