/* =====================================================================
   JALARAM IMITATION JEWELLERY – Material Management (Stage 1 + Stage 2)
   ===================================================================== */
'use strict';

const CFG = window.APP_CONFIG;
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey);

const S = { session: null, me: null, isAdmin: false, materials: [], members: [], designs: [], suppliers: [], channel: null };

/* ---------------------------- helpers ---------------------------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n = v => Number(v || 0);
const fmt = v => n(v).toLocaleString('en-IN');
const money = v => '₹' + n(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const monthStart = () => today().slice(0, 8) + '01';
const dmy = s => s ? s.slice(0, 10).split('-').reverse().join('-') : '';
const dt = s => s ? new Date(s).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' }) : '';
const normSize = v => { let s = String(v ?? '').toUpperCase().replace(/[×*]/g, 'X').replace(/\s|MM/g, '').replace(/^0+(?=\d)/, ''); if (/^\d+\.\d+$/.test(s)) s = s.replace(/0+$/, '').replace(/\.$/, ''); return s; };
const size = v => { const s = normSize(v); return s ? `${s} MM` : ''; };
/* natural order for sizes: 1, 1.5, 2, 2X3, 2X5, 3X6, 10 */
const sizeKey = v => String(normSize(v)).split('X').map(x => (Number(x) || 0).toFixed(3).padStart(12, '0')).join('X');
const cmpSize = (a, b) => sizeKey(a).localeCompare(sizeKey(b));
const matLabel = m => `${m.name} – ${size(m.size_mm)}`;
const sum = (arr, k) => arr.reduce((a, r) => a + n(typeof k === 'function' ? k(r) : r[k]), 0);

function colorOf(pct) {
  if (pct === null || pct === undefined) return 'grey';
  if (pct < 25) return 'red';
  if (pct < 50) return 'orange';
  if (pct < 75) return 'yellow';
  return 'green';
}
const colorName = { red: 'RED', orange: 'ORANGE', yellow: 'YELLOW', green: 'GREEN', grey: 'Set max capacity' };

function toast(msg, type = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + type; t.textContent = msg;
  $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), type === 'err' ? 6000 : 3500);
}
function errMsg(e) {
  const m = e?.message || String(e);
  if (/duplicate key.*emp_code/i.test(m)) return 'This Employee ID already exists';
  if (/materials_name_size_uq|duplicate key/i.test(m)) return 'This entry already exists (same name and size)';
  if (/violates foreign key/i.test(m)) return 'Cannot delete: this record is used in transactions';
  return m;
}
async function q(p) { const { data, error } = await p; if (error) throw error; return data; }
async function rpc(fn, args) { return q(sb.rpc(fn, args)); }

/* fetch all rows of a table/view, 1000 at a time */
async function fetchAll(table, build = x => x, select = '*') {
  let out = [], from = 0;
  for (;;) {
    const rows = await q(build(sb.from(table).select(select)).range(from, from + 999));
    out = out.concat(rows);
    if (rows.length < 1000) break;
    from += 1000;
  }
  return out;
}

async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  try { return await fn(); }
  catch (e) { toast(errMsg(e), 'err'); console.error(e); }
  finally { if (btn) btn.disabled = false; }
}

function formData(form) {
  const o = {};
  new FormData(form).forEach((v, k) => { o[k] = typeof v === 'string' ? v.trim() : v; });
  return o;
}

function openModal(html) { $('#modalBody').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modalBody').innerHTML = ''; }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' || e.target.closest('[data-close]')) closeModal(); });

/* ---------------------------- tables & export ---------------------------- */
/* cols: [{k, l, f?:'num'|'money'|'date'|'size'|fn, total?:true}] */
function cell(c, r) {
  const v = r[c.k];
  if (typeof c.f === 'function') return c.f(v, r);
  switch (c.f) {
    case 'num': return fmt(v);
    case 'money': return money(v);
    case 'date': return dmy(v);
    case 'size': return size(v);
    case 'dt': return dt(v);
    default: return esc(v);
  }
}
function plain(c, r) {
  const v = r[c.k];
  if (c.x) return c.x(v, r);
  switch (c.f) {
    case 'num': case 'money': return n(v);
    case 'date': return dmy(v);
    case 'size': { const z = normSize(v); return /^\d+(\.\d+)?$/.test(z) ? Number(z) : z; }
    case 'dt': return dt(v);
    default: return typeof c.f === 'function' ? (v ?? '') : (v ?? '');
  }
}
const isNumCol = c => ['num', 'money'].includes(c.f) || c.numeric;
function table(cols, rows, { empty = 'No records found', foot = true, rowAttr } = {}) {
  if (!rows.length) return `<div class="table-wrap"><div class="empty">${esc(empty)}</div></div>`;
  const hasTotal = foot && cols.some(c => c.total);
  return `<div class="table-wrap"><table>
    <thead><tr>${cols.map(c => `<th class="${isNumCol(c) ? 'num' : ''}">${esc(c.l)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => r.__group
      ? `<tr class="group-row"><td colspan="${cols.length}">${r.__group}</td></tr>`
      : `<tr ${rowAttr ? rowAttr(r) : ''}>${cols.map(c => `<td class="${isNumCol(c) ? 'num' : ''}">${cell(c, r)}</td>`).join('')}</tr>`).join('')}</tbody>
    ${hasTotal ? `<tfoot><tr>${cols.map((c, i) => `<td class="${isNumCol(c) ? 'num' : ''}">${c.total ? (c.f === 'money' ? money(sum(rows.filter(r => !r.__group), c.k)) : fmt(sum(rows.filter(r => !r.__group), c.k))) : (i === 0 ? 'Total' : '')}</td>`).join('')}</tr></tfoot>` : ''}
  </table></div>`;
}

function exportExcel(title, cols, rows) {
  if (!window.XLSX) return toast('Excel library is still loading, try again', 'err');
  const data = rows.filter(r => !r.__group).map(r => Object.fromEntries(cols.filter(c => !c.noExport).map(c => [c.l, plain(c, r)])));
  const ws = XLSX.utils.json_to_sheet(data);
  ws['!cols'] = cols.filter(c => !c.noExport).map(c => ({ wch: Math.max(10, c.l.length + 2) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, title.slice(0, 30).replace(/[\\/?*[\]:]/g, ''));
  XLSX.writeFile(wb, `${title.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '_')}_${today()}.xlsx`);
}

function exportPDF(title, cols, rows, subtitle = '', win = null) {
  const ec = cols.filter(c => !c.noExport);
  const w = win || window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to download PDF', 'err');
  const body = rows.map(r => r.__group
    ? `<tr class="g"><td colspan="${ec.length}">${r.__group}</td></tr>`
    : `<tr>${ec.map(c => `<td class="${isNumCol(c) ? 'n' : ''}">${esc(plain(c, r) === '' ? '' : (isNumCol(c) ? (c.f === 'money' ? money(r[c.k]) : fmt(r[c.k])) : plain(c, r)))}</td>`).join('')}</tr>`).join('');
  const hasTotal = ec.some(c => c.total);
  const flat = rows.filter(r => !r.__group);
  const foot = hasTotal ? `<tfoot><tr>${ec.map((c, i) => `<td class="${isNumCol(c) ? 'n' : ''}">${c.total ? (c.f === 'money' ? money(sum(flat, c.k)) : fmt(sum(flat, c.k))) : (i === 0 ? 'Total' : '')}</td>`).join('')}</tr></tfoot>` : '';
  w.document.open();
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Noto+Sans+Gujarati:wght@400;600&display=swap" rel="stylesheet">
  <style>
    @page { size: A4 ${ec.length > 7 ? 'landscape' : 'portrait'}; margin: 12mm; }
    body { font-family: Inter, "Noto Sans Gujarati", sans-serif; color: #111; font-size: 11px; }
    h1 { font-size: 16px; margin: 0; } h2 { font-size: 13px; margin: 4px 0 2px; color: #7a5a14; }
    .meta { color: #555; margin-bottom: 10px; font-size: 10.5px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #bbb; padding: 4px 6px; text-align: left; }
    th { background: #f3ead6; } .n { text-align: right; white-space: nowrap; }
    tr.g td { background: #faf3e3; font-weight: 700; } tfoot td { font-weight: 700; background: #f5f5f5; }
    thead { display: table-header-group; }
  </style></head><body>
  <h1>${esc(CFG.companyName)}</h1><h2>${esc(title)}</h2>
  <div class="meta">${esc(subtitle)} ${subtitle ? '·' : ''} Generated: ${esc(new Date().toLocaleString('en-IN'))} · By: ${esc(S.me?.full_name || S.session?.user?.email || '')}</div>
  <table><thead><tr>${ec.map(c => `<th class="${isNumCol(c) ? 'n' : ''}">${esc(c.l)}</th>`).join('')}</tr></thead><tbody>${body || `<tr><td colspan="${ec.length}">No records</td></tr>`}</tbody>${foot}</table>
  <script>document.fonts.ready.then(()=>setTimeout(()=>window.print(),200));<\/script>
  </body></html>`);
  w.document.close();
}

function exportButtons(id) {
  return `<div class="toolbar"><button class="btn small" data-xls="${id}">⬇ Excel</button><button class="btn small" data-pdf="${id}">⬇ PDF</button></div>`;
}
/* register export handlers for a block */
function bindExport(root, id, getter) {
  const x = $(`[data-xls="${id}"]`, root), p = $(`[data-pdf="${id}"]`, root);
  if (x) x.onclick = () => { const g = getter(); exportExcel(g.title, g.cols, g.rows); };
  if (p) p.onclick = () => { const g = getter(); exportPDF(g.title, g.cols, g.rows, g.subtitle); };
}

/* ---------------------------- shared data ---------------------------- */
async function loadMasters() {
  const [mats, mems, des, sups, cats] = await Promise.all([
    fetchAll('materials', b => b.order('name').order('size_mm')),
    fetchAll('team_members', b => b.order('name')),
    fetchAll('designs', b => b.order('design_no')),
    fetchAll('suppliers', b => b.order('name')),
    fetchAll('categories', b => b.order('id')),
  ]);
  mats.sort((a, b) => a.name.localeCompare(b.name) || cmpSize(a.size_mm, b.size_mm));
  mats.sort((a, b) => a.name.localeCompare(b.name) || cmpSize(a.size_mm, b.size_mm));
  S.materials = mats; S.members = mems; S.designs = des; S.suppliers = sups; S.categories = cats;
}
function categoryOptions(selected = '') {
  const names = [...S.categories.map(c => c.name)];
  S.materials.forEach(m => { if (m.category && !names.includes(m.category)) names.push(m.category); });
  return `<option value="">— Category પસંદ કરો —</option>` + names.map(x => `<option ${x === selected ? 'selected' : ''}>${esc(x)}</option>`).join('')
    + `<option value="__new" class="opt-new">+ CATEGORY</option>`;
}
const matById = id => S.materials.find(m => m.id === Number(id));
const supById = id => S.suppliers.find(x => x.id === Number(id));
function supplierOptions(selected = '', placeholder = '— વેપારી પસંદ કરો —') {
  return `<option value="">${placeholder}</option>` + S.suppliers.filter(x => x.active || String(x.id) === String(selected))
    .map(x => `<option value="${x.id}" ${String(selected) === String(x.id) ? 'selected' : ''}>${esc(x.name)} (${esc(x.whatsapp)})</option>`).join('');
}
const waLink = (num, text) => `https://wa.me/91${num}?text=${encodeURIComponent(text)}`;
const memById = id => S.members.find(m => m.id === Number(id));

function materialOptions(selected = '', { activeOnly = true, placeholder = 'Select material' } = {}) {
  return `<option value="">${placeholder}</option>` + S.materials.filter(m => !activeOnly || m.active)
    .map(m => `<option value="${m.id}" ${String(selected) === String(m.id) ? 'selected' : ''}>${esc(matLabel(m))}</option>`).join('');
}
function memberOptions(selected = '', { activeOnly = true, placeholder = 'Select team member' } = {}) {
  return `<option value="">${placeholder}</option>` + S.members.filter(m => !activeOnly || m.status === 'Active')
    .map(m => `<option value="${m.id}" ${String(selected) === String(m.id) ? 'selected' : ''}>${esc(m.name)} (${esc(m.emp_code)})${m.status !== 'Active' ? ' – Inactive' : ''}</option>`).join('');
}
function branchList() { return [...new Set(S.members.map(m => m.branch).filter(Boolean))].sort(); }
function designDatalist(id = 'designList') {
  return `<datalist id="${id}">${S.designs.map(d => `<option value="${esc(d.design_no)}">${esc(d.design_name || '')}</option>`).join('')}</datalist>`;
}

/* ---------------------------- searchable select ----------------------------
   Turns a <select> into a type-to-search box. "c cut 3mm" finds "c cut – 3 MM".
   The original select stays in the form (hidden), so values and change events work as before. */
const norm = t => String(t).toLowerCase().replace(/[–—\-_,()]/g, ' ').replace(/\s+/g, ' ').trim();
function matches(label, query) {
  const l = norm(label), compact = l.replace(/\s/g, '');
  return norm(query).split(' ').filter(Boolean).every(tok => l.includes(tok) || compact.includes(tok));
}
function enhanceSelect(sel) {
  if (!sel || sel.dataset.enhanced) return;
  sel.dataset.enhanced = '1';
  const box = document.createElement('div'); box.className = 'combo';
  const inp = document.createElement('input'); inp.type = 'text'; inp.className = 'combo-input'; inp.autocomplete = 'off';
  const list = document.createElement('div'); list.className = 'combo-list hidden';
  sel.parentNode.insertBefore(box, sel); box.append(inp, list, sel); sel.classList.add('combo-native'); sel.tabIndex = -1;
  const opts = () => [...sel.options].filter(o => o.value !== '');
  const placeholder = () => (sel.options[0] && sel.options[0].value === '' ? sel.options[0].textContent : 'Search…');
  const showSelected = () => { const o = sel.selectedOptions[0]; inp.value = o && o.value !== '' ? o.textContent : ''; inp.placeholder = '🔍 ' + placeholder(); };
  let items = [], active = 0;
  const render = q => {
    items = opts().filter(o => !q || matches(o.textContent, q));
    active = 0;
    list.innerHTML = items.length ? items.map((o, i) => `<div class="combo-opt${i === 0 ? ' on' : ''}" data-i="${i}">${esc(o.textContent)}</div>`).join('')
      : `<div class="combo-empty">No match for "${esc(q)}"</div>`;
    list.classList.remove('hidden');
  };
  const pick = i => {
    const o = items[i]; if (!o) return;
    sel.value = o.value; showSelected(); list.classList.add('hidden');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const move = d => {
    const els = $$('.combo-opt', list); if (!els.length) return;
    els[active]?.classList.remove('on'); active = (active + d + els.length) % els.length;
    els[active].classList.add('on'); els[active].scrollIntoView({ block: 'nearest' });
  };
  inp.addEventListener('focus', () => { inp.select(); render(''); });
  inp.addEventListener('input', () => render(inp.value));
  inp.addEventListener('keydown', e => {
    const closed = list.classList.contains('hidden');
    if (e.key === 'ArrowDown' && (!closed || e.altKey)) { e.preventDefault(); if (closed) render(''); else move(1); }
    else if (e.key === 'ArrowUp' && !closed) { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { if (!list.classList.contains('hidden')) { e.preventDefault(); pick(active); } }
    else if (e.key === 'Escape') { list.classList.add('hidden'); showSelected(); }
  });
  list.addEventListener('mousedown', e => { const el = e.target.closest('.combo-opt'); if (el) { e.preventDefault(); pick(Number(el.dataset.i)); } });
  inp.addEventListener('blur', () => setTimeout(() => { list.classList.add('hidden'); showSelected(); }, 150));
  sel.addEventListener('change', showSelected);
  sel.addEventListener('invalid', () => inp.setCustomValidity && inp.focus());
  showSelected();
}
/* every material / team-member / issue-line picker gets search */
function enhanceAll(root) {
  $$('select', root).forEach(sel => {
    const n = sel.name || '', c = sel.className || '', id = sel.id || '';
    if (/^(material_id|member_id|issue_item)$/.test(n) || /\blm\b/.test(c) || /^(hMat|aMem|dMat|dMem|rMat|rMem)$/.test(id)) enhanceSelect(sel);
  });
}

/* ---------------------------- router ---------------------------- */
const NAV = [
  ['Main'],
  ['dashboard', '◧', 'Dashboard'],
  ['advisor', '📊', 'Business Advisor (સલાહકાર)'],
  ['Stock'],
  ['materials', '◈', 'Material Master'],
  ['vendors', '🏪', 'Vendors (વેપારી)'],
  ['order', '📲', 'WhatsApp Order'],
  ['stock-in', '↓', 'Material In-Stock'],
  ['stock-out', '↑', 'Material Out-Stock'],
  ['history', '☰', 'Material History'],
  ['Team (Stage 2)'],
  ['team', '👤', 'Team Members'],
  ['issue', '➜', 'Material Issue'],
  ['return', '↩', 'Material Return'],
  ['accounts', '₹', 'Member Account'],
  ['Reports'],
  ['usage', '📒', 'Material Used Ledger'],
  ['design-report', '◆', 'Design-wise Usage'],
  ['reports', '⬇', 'Reports & Export'],
];
const PAGES = {};

function renderNav() {
  $('#nav').innerHTML = NAV.filter(x => !x[3] || S.isAdmin).map(x => x.length === 1
    ? `<div class="nav-group">${esc(x[0])}</div>`
    : `<a href="#/${x[0]}" data-route="${x[0]}"><span class="ic">${x[1]}</span>${esc(x[2])}</a>`).join('');
}

async function route() {
  const [name, arg] = (location.hash.replace(/^#\/?/, '') || 'dashboard').split('/');
  const page = PAGES[name] || PAGES.dashboard;
  const item = NAV.find(x => x[0] === name) || NAV[1];
  $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.route === (PAGES[name] ? name : 'dashboard')));
  $('#pageTitle').textContent = item[2];
  $('#sidebar').classList.remove('open');
  closeModal();
  if (S.channel) { sb.removeChannel(S.channel); S.channel = null; }
  const view = $('#view');
  view.innerHTML = '<div class="loading">Loading…</div>';
  try { await page(view, arg ? decodeURIComponent(arg) : undefined); enhanceAll(view); }
  catch (e) { console.error(e); view.innerHTML = `<div class="panel"><b>Error:</b> ${esc(errMsg(e))}</div>`; }
}
window.addEventListener('hashchange', route);
$('#menuBtn').onclick = () => $('#sidebar').classList.toggle('open');

/* live refresh: re-render current page when any stock movement happens (debounced) */
function liveRefresh(fn) {
  let t;
  if (S.channel) { sb.removeChannel(S.channel); S.channel = null; }
  S.channel = sb.channel('stock-live-' + Date.now());
  ['purchases', 'stock_outs', 'issue_items', 'returns', 'consumptions', 'materials'].forEach(tb =>
    S.channel.on('postgres_changes', { event: '*', schema: 'public', table: tb }, () => { clearTimeout(t); t = setTimeout(fn, 600); }));
  S.channel.subscribe();
}

/* =====================================================================
   DASHBOARD
   ===================================================================== */
PAGES.dashboard = async (el) => {
  const [stock, cons, acct] = await Promise.all([
    fetchAll('v_material_stock', b => b.order('name').order('size_mm')),
    fetchAll('v_consumptions'),
    fetchAll('v_member_account'),
  ]);
  const active = stock.filter(s => s.active);
  const low = active.filter(s => s.stock_pct !== null && s.stock_pct < 25);
  const issued = sum(stock, 'issued'), consumed = sum(stock, 'consumed'), returned = sum(stock, 'returned'), pending = sum(stock, 'with_team');
  const stockValue = sum(active, s => n(s.available) * n(s.avg_rate)), teamValue = sum(stock, s => n(s.with_team) * n(s.avg_rate));
  // indicator order: RED → ORANGE → YELLOW → GREEN → no capacity; lowest % first inside each colour
  const ORDER = ['red', 'orange', 'yellow', 'green', 'grey'];
  const GROUP_LABEL = { red: '🔴 RED – 0–25% (Low stock)', orange: '🟠 ORANGE – 25–50%', yellow: '🟡 YELLOW – 50–75%', green: '🟢 GREEN – 75–100%', grey: '⚪ Max capacity not set' };
  const sorted = [...active].sort((a, b) => ORDER.indexOf(colorOf(a.stock_pct)) - ORDER.indexOf(colorOf(b.stock_pct)) || n(a.stock_pct) - n(b.stock_pct));
  low.sort((a, b) => n(a.stock_pct) - n(b.stock_pct));

  const byDesign = {};
  cons.forEach(c => { const d = byDesign[c.design_no] ||= { design_no: c.design_no, design_name: c.design_name, qty: 0, cost: 0 }; d.qty += n(c.qty); d.cost += n(c.cost); });
  const designs = Object.values(byDesign).sort((a, b) => b.qty - a.qty).slice(0, 8);
  const maxD = Math.max(1, ...designs.map(d => d.qty));

  const byMem = {};
  acct.forEach(a => { const m = byMem[a.member_id] ||= { name: a.member_name, emp: a.emp_code, issued: 0, used: 0, returned: 0, pending: 0 }; m.issued += a.issued; m.used += a.used; m.returned += a.returned; m.pending += a.pending; });
  const mems = Object.values(byMem).sort((a, b) => b.used - a.used).slice(0, 8);

  const mS = monthStart(), yS = today().slice(0, 4) + '-01-01';
  const usedM = cons.filter(c => c.cons_date >= mS), usedY = cons.filter(c => c.cons_date >= yS);
  el.innerHTML = `
  <a class="adv-box" href="#/advisor" id="advBox"><span>📊 <b>બિઝનેસ સલાહકાર</b></span><span id="advBoxTxt" class="muted">ચેતવણી તપાસું છું…</span><b class="go">ખોલો ›</b></a>
  <a class="used-box" href="#/usage" title="Open material-wise ledger">
    <div class="ub-head">📒 વપરાયેલું મટીરીયલ <span>(Material Used in Products)</span><b>Ledger જુઓ ›</b></div>
    <div class="ub-grid">
      <div><div class="k">આ મહિનો · ${new Date().toLocaleString('en-IN', { month: 'long' })}</div><div class="v">${money(sum(usedM, 'cost'))}</div><div class="s">${fmt(sum(usedM, 'qty'))} pcs</div></div>
      <div><div class="k">આ વર્ષ · ${today().slice(0, 4)}</div><div class="v">${money(sum(usedY, 'cost'))}</div><div class="s">${fmt(sum(usedY, 'qty'))} pcs</div></div>
    </div>
  </a>
  <div class="stats">
    <div class="stat value"><div class="k">Stock Value in Company (₹)</div><div class="v">${money(stockValue)}</div><div class="s">available pieces × average purchase rate</div></div>
    <div class="stat"><div class="k">Available Company Stock</div><div class="v">${fmt(sum(active, 'available'))}</div><div class="s">pieces · ${active.length} material sizes</div></div>
    <div class="stat"><div class="k">Total Material Issued to Team</div><div class="v">${fmt(issued)}</div><div class="s">pieces</div></div>
    <div class="stat"><div class="k">Total Material Consumed</div><div class="v">${fmt(consumed)}</div><div class="s">used in production · ${money(sum(cons, 'cost'))}</div></div>
    <div class="stat"><div class="k">Total Material Returned</div><div class="v">${fmt(returned)}</div><div class="s">back to stock</div></div>
    <div class="stat"><div class="k">Pending with Team Members</div><div class="v">${fmt(pending)}</div><div class="s">issued − used − returned · ${money(teamValue)}</div></div>
    <div class="stat ${low.length ? 'alert' : ''}"><div class="k">Low Stock Alert</div><div class="v">${low.length}</div><div class="s">sizes below 25%</div></div>
  </div>

  <div class="panel">
    <div class="panel-head"><h3>Stock Indicator – every material & size</h3>
      <div class="legend"><span><i style="background:var(--red)"></i>0–25% RED</span><span><i style="background:var(--orange)"></i>25–50% ORANGE</span><span><i style="background:var(--yellow)"></i>50–75% YELLOW</span><span><i style="background:var(--green)"></i>75–100% GREEN</span><span><i style="background:var(--grey)"></i>No max capacity</span></div></div>
    ${active.length ? ORDER.map(col => { const g = sorted.filter(s => colorOf(s.stock_pct) === col); return g.length ? `<div class="ind-group"><div class="ind-head c-${col}">${GROUP_LABEL[col]} <span class="muted">(${g.length})</span></div><div class="ind-grid">${g.map(s => {
      const c = colorOf(s.stock_pct);
      return `<div class="ind c-${c}" data-mat="${s.id}" title="Open history">
        <div class="t">${esc(s.name)} – ${size(s.size_mm)}</div>
        <div class="bar"><span style="width:${Math.min(100, Math.max(0, n(s.stock_pct)))}%"></span></div>
        <div class="m"><span>${fmt(s.available)} / ${s.max_capacity ? fmt(s.max_capacity) : '—'}</span><b>${s.stock_pct === null ? '—' : s.stock_pct + '%'}</b></div>
        <div class="m"><span>With team: ${fmt(s.with_team)}</span><span>${colorName[c]}</span></div></div>`;
    }).join('')}</div></div>` : ''; }).join('') : '<div class="empty">No materials yet. Start from <a href="#/materials">Material Master</a>.</div>'}
  </div>

  <div class="grid g2">
    <div class="panel"><div class="panel-head"><h3>Low Stock Alert</h3><div class="toolbar"><a href="#/order" class="btn small primary">📲 WhatsApp Order</a><a href="#/stock-in" class="btn small">+ Purchase</a></div></div>
      ${table([{ k: 'name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'available', l: 'Available', f: 'num' }, { k: 'max_capacity', l: 'Max', f: 'num' }, { k: 'stock_pct', l: '%', f: v => `<span class="pill dot c-red">${v}%</span>` }], low, { empty: 'All materials are above 25% 👍', foot: false })}
    </div>
    <div class="panel"><div class="panel-head"><h3>Design-wise Material Consumption</h3><a href="#/design-report" class="btn small">Full report</a></div>
      ${designs.length ? `<div class="bars-list">${designs.map(d => `<div class="bl-row"><span><b>${esc(d.design_no)}</b> ${esc(d.design_name || '')}</span><div class="bar"><span style="width:${(d.qty / maxD) * 100}%"></span></div><span class="num">${fmt(d.qty)} pcs</span></div>`).join('')}</div>` : '<div class="empty">No consumption entered yet</div>'}
    </div>
  </div>
  <div class="panel"><div class="panel-head"><h3>Team Member-wise Material Usage</h3><a href="#/accounts" class="btn small">All accounts</a></div>
    ${table([{ k: 'name', l: 'Team Member' }, { k: 'emp', l: 'Emp ID' }, { k: 'issued', l: 'Issued', f: 'num', total: 1 }, { k: 'used', l: 'Used', f: 'num', total: 1 }, { k: 'returned', l: 'Returned', f: 'num', total: 1 }, { k: 'pending', l: 'Pending', f: 'num', total: 1 }], mems, { empty: 'No material issued to team yet' })}
  </div>`;
  $$('.ind', el).forEach(d => d.onclick = () => location.hash = '#/history/' + d.dataset.mat);
  advisorCompute().then(async r => {
    const box = $('#advBoxTxt'); if (!box) return;
    const red = r.alerts.filter(a => a.sev === 'red').length;
    let tips = 0; if (ADVISOR_TIPS_ON) try { const d = await q(sb.from('advisor_daily').select('tips').eq('day', today())); tips = d[0]?.tips?.length || 0; } catch (e) {}
    box.innerHTML = `આજે <b>${r.alerts.length}</b> ચેતવણી${red ? ` (<span class="red-t">${red} તાત્કાલિક</span>)` : ''}${ADVISOR_TIPS_ON ? ' · ' + (tips ? `<b>${tips}</b> ટિપ્સ` : 'આજની નવી ટિપ્સ') : ' · AI સલાહ'}`;
    $('#advBox').classList.toggle('has-red', red > 0);
  }).catch(() => { const b = $('#advBoxTxt'); if (b) b.textContent = 'ખોલીને જુઓ'; });
  liveRefresh(() => PAGES.dashboard(el));
};

/* =====================================================================
   MATERIAL MASTER (with max stock capacity)
   ===================================================================== */
PAGES.materials = async (el) => {
  await loadMasters();
  const stock = (await fetchAll('v_material_stock', b => b.order('name').order('size_mm'))).sort((a, b) => a.name.localeCompare(b.name) || cmpSize(a.size_mm, b.size_mm));
  el.innerHTML = `
  <div class="panel"><h3 id="matFormTitle">Add Material</h3><p class="sub">Each MM size is a separate stock item. Maximum Stock Capacity drives the colour indicator.</p>
    <form id="matForm"><input type="hidden" name="id">
      <div class="form-grid">
        <label>Material Name *<input name="name" required placeholder="Brass Ball" list="matNames"></label>
        <label>Size (MM) *<input name="size_mm" required maxlength="20" placeholder="1 / 1.5 / 2X3" autocomplete="off" class="caps" title="નંબર (1, 1.5) અથવા 2X3 જેવી સાઇઝ"></label>
        <label>Category<select name="category" id="matCat">${categoryOptions()}</select></label>
        <label>Rate per Piece (₹)<input name="rate_per_piece" type="number" step="0.0001" min="0" value="0"></label>
        <label>Opening Stock (Pieces)<input name="opening_stock" type="number" min="0" step="1" value="0"></label>
        <label>Maximum Stock Capacity *<input name="max_capacity" type="number" min="0" step="1" required value="0"></label>
        <label>Main Vendor (વેપારી)<select name="supplier_id">${supplierOptions()}</select></label>
        <label>Status<select name="active"><option value="true">Active</option><option value="false">Inactive</option></select></label>
      </div>
      <datalist id="matNames">${[...new Set(S.materials.map(m => m.name))].map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="form-actions"><button class="btn primary" type="submit">Save Material</button><button class="btn" type="reset" id="matReset">Clear</button></div>
    </form></div>
  <div class="panel"><div class="panel-head"><h3>Materials (${stock.length})</h3><input id="matSearch" placeholder="Search…" style="max-width:220px">${exportButtons('mat')}</div>
    <div id="matTable"></div></div>`;

  const cols = [
    { k: 'name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'category', l: 'Category' },
    { k: 'rate_per_piece', l: 'Rate/pc', f: 'money' }, { k: 'opening_stock', l: 'Opening', f: 'num' },
    { k: 'purchased', l: 'Purchased', f: 'num' }, { k: 'available', l: 'Available', f: 'num' },
    { k: 'with_team', l: 'With Team', f: 'num' }, { k: 'max_capacity', l: 'Max Capacity', f: 'num' },
    { k: 'stock_pct', l: 'Indicator', f: v => `<span class="pill dot c-${colorOf(v)}">${v === null ? '—' : v + '%'}</span>`, x: v => v === null ? '' : v + '%' },
    { k: 'id', l: 'Vendor', f: v => esc(supById(matById(v)?.supplier_id)?.name || '—'), x: v => supById(matById(v)?.supplier_id)?.name || '' },
    { k: 'active', l: 'Status', f: v => v ? '<span class="pill on">Active</span>' : '<span class="pill off">Inactive</span>', x: v => v ? 'Active' : 'Inactive' },
    { k: 'id', l: '', noExport: 1, f: (v) => `<div class="row-actions"><button class="btn small" data-edit="${v}">Edit</button><a class="btn small" href="#/history/${v}">History</a>${S.isAdmin ? `<button class="btn small danger" data-del="${v}">Delete</button>` : ''}</div>` },
  ];
  let rows = stock;
  const draw = () => {
    const s = $('#matSearch').value.toLowerCase();
    rows = stock.filter(r => !s || `${r.name} ${r.size_mm} ${r.category || ''}`.toLowerCase().includes(s));
    $('#matTable').innerHTML = table(cols, rows, { foot: false });
    $$('[data-edit]', el).forEach(b => b.onclick = () => {
      const m = matById(b.dataset.edit); const f = $('#matForm');
      Object.entries(m).forEach(([k, v]) => { if (f.elements[k]) f.elements[k].value = String(v ?? ''); });
      $('#matFormTitle').textContent = 'Edit Material: ' + matLabel(m); window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $$('[data-del]', el).forEach(b => b.onclick = () => busy(b, async () => {
      if (!confirm('Delete this material? Only possible when it has no transactions.')) return;
      await q(sb.from('materials').delete().eq('id', b.dataset.del)); toast('Material deleted', 'ok'); route();
    }));
  };
  $('#matSearch').oninput = draw; draw();
  const catSel = $('#matCat');
  catSel.addEventListener('change', () => {
    if (catSel.value !== '__new') return;
    catSel.value = '';
    openModal(`<h3>+ CATEGORY</h3><form id="catForm"><label>Category નું નામ<input name="cname" required maxlength="40" class="caps" placeholder="દા.ત. STONE" autocomplete="off"></label>
      <div class="form-actions"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" data-close>Cancel</button></div></form>`);
    const inp = $('#catForm').elements.cname; inp.focus();
    inp.addEventListener('input', () => { const p = inp.selectionStart; inp.value = inp.value.toUpperCase(); inp.setSelectionRange(p, p); });
    $('#catForm').onsubmit = ev => { ev.preventDefault(); busy(ev.submitter, async () => {
      const name = inp.value.trim().toUpperCase(); if (!name) return;
      if (!S.categories.some(c => c.name === name)) await q(sb.from('categories').insert({ name }));
      S.categories = await fetchAll('categories', b => b.order('id'));
      if (!S.categories.some(c => c.name === name)) S.categories.push({ name });
      catSel.innerHTML = categoryOptions(name); catSel.value = name;
      closeModal(); toast('Category added: ' + name, 'ok');
    }); };
  });
  ['name'].forEach(f => { const i = $('#matForm').elements[f]; i.classList.add('caps'); i.addEventListener('input', () => { const p = i.selectionStart; i.value = i.value.toUpperCase(); i.setSelectionRange(p, p); }); });
  bindExport(el, 'mat', () => ({ title: 'Material Master', cols, rows }));
  $('#matReset').onclick = () => { $('#matForm').elements.id.value = ''; $('#matFormTitle').textContent = 'Add Material'; };
  $('#matForm').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(e.target);
    const rec = { name: (d.name || '').trim().toUpperCase(), size_mm: normSize(d.size_mm), category: d.category && d.category !== '__new' ? d.category.trim().toUpperCase() : null, rate_per_piece: n(d.rate_per_piece),
      opening_stock: Math.trunc(n(d.opening_stock)), max_capacity: Math.trunc(n(d.max_capacity)), active: d.active === 'true',
      supplier_id: d.supplier_id ? Number(d.supplier_id) : null };
    if (d.id) await q(sb.from('materials').update(rec).eq('id', d.id)); else await q(sb.from('materials').insert(rec));
    toast('Material saved', 'ok'); route();
  }); };
};

/* =====================================================================
   VENDORS (વેપારી) – name + WhatsApp number
   ===================================================================== */
PAGES.vendors = async (el) => {
  await loadMasters();
  const orders = await fetchAll('purchase_orders', b => b.order('created_at', { ascending: false }));
  el.innerHTML = `
  <div class="panel"><h3 id="vTitle">વેપારી ઉમેરો (Add Vendor)</h3><p class="sub">અહીં ઉમેરેલા વેપારીને <b>WhatsApp Order</b> પેજમાંથી એક ક્લિકમાં ઓર્ડર મોકલી શકાશે.</p>
    <form id="vForm"><input type="hidden" name="id"><div class="form-grid">
      <label>વેપારીનું નામ (Vendor Name) *<input name="name" required></label>
      <label>WhatsApp Mobile Number *<input name="whatsapp" required inputmode="numeric" placeholder="10 અંકનો નંબર"></label>
      <label>Contact Person<input name="contact_person"></label>
      <label>City / Area<input name="city"></label>
      <label>Notes<input name="notes" placeholder="શું આપે છે, ભાવ વગેરે"></label>
      <label>Status<select name="active"><option value="true">Active</option><option value="false">Inactive</option></select></label>
    </div><div class="form-actions"><button class="btn primary">Save Vendor</button><button class="btn" type="reset" id="vReset">Clear</button></div></form></div>
  <div class="panel"><div class="panel-head"><h3>Vendors (${S.suppliers.length})</h3><input id="vSearch" placeholder="Search…" style="max-width:220px">${exportButtons('ven')}</div><div id="vTable"></div></div>`;
  const matCount = id => S.materials.filter(m => m.supplier_id === id).length;
  const cols = [{ k: 'name', l: 'Vendor' }, { k: 'whatsapp', l: 'WhatsApp', f: v => `<a href="${waLink(v, 'નમસ્તે')}" target="_blank" rel="noopener">📲 ${esc(v)}</a>`, x: v => v },
    { k: 'contact_person', l: 'Contact' }, { k: 'city', l: 'City' },
    { k: 'id', l: 'Materials', f: v => fmt(matCount(v)), x: v => matCount(v), numeric: 1 },
    { k: 'id', l: 'Orders sent', f: v => fmt(orders.filter(o => o.supplier_id === v).length), x: v => orders.filter(o => o.supplier_id === v).length, numeric: 1 },
    { k: 'notes', l: 'Notes' },
    { k: 'active', l: 'Status', f: v => v ? '<span class="pill on">Active</span>' : '<span class="pill off">Inactive</span>', x: v => v ? 'Active' : 'Inactive' },
    { k: 'id', l: '', noExport: 1, f: v => `<div class="row-actions"><button class="btn small" data-edit="${v}">Edit</button>${S.isAdmin ? `<button class="btn small danger" data-del="${v}">Delete</button>` : ''}</div>` }];
  let rows = S.suppliers;
  const draw = () => {
    const t = $('#vSearch').value;
    rows = S.suppliers.filter(x => matches(`${x.name} ${x.whatsapp} ${x.contact_person || ''} ${x.city || ''}`, t));
    $('#vTable').innerHTML = table(cols, rows, { foot: false, empty: 'હજુ કોઈ વેપારી ઉમેર્યો નથી' });
    $$('[data-edit]', el).forEach(b => b.onclick = () => {
      const v = supById(b.dataset.edit), f = $('#vForm');
      Object.entries(v).forEach(([k, val]) => { if (f.elements[k]) f.elements[k].value = String(val ?? ''); });
      $('#vTitle').textContent = 'Edit Vendor: ' + v.name; window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $$('[data-del]', el).forEach(b => b.onclick = () => busy(b, async () => {
      if (!confirm('આ વેપારી કાઢી નાખવો છે?')) return;
      await q(sb.from('suppliers').delete().eq('id', b.dataset.del)); toast('Vendor deleted', 'ok'); route();
    }));
  };
  $('#vSearch').oninput = draw; draw();
  bindExport(el, 'ven', () => ({ title: 'Vendors', cols, rows }));
  $('#vReset').onclick = () => { $('#vForm').elements.id.value = ''; $('#vTitle').textContent = 'વેપારી ઉમેરો (Add Vendor)'; };
  $('#vForm').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(e.target);
    const num = d.whatsapp.replace(/[\s\-+]/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
    if (!/^\d{10}$/.test(num)) throw new Error('WhatsApp નંબર 10 અંકનો લખો');
    const rec = { name: d.name, whatsapp: num, contact_person: d.contact_person || null, city: d.city || null, notes: d.notes || null, active: d.active === 'true' };
    if (d.id) await q(sb.from('suppliers').update(rec).eq('id', d.id)); else await q(sb.from('suppliers').insert(rec));
    toast('Vendor saved', 'ok'); route();
  }); };
};

/* =====================================================================
   WHATSAPP ORDER – materials running short → message to vendor
   ===================================================================== */
PAGES.order = async (el) => {
  await loadMasters();
  const [stock, orders] = await Promise.all([
    fetchAll('v_material_stock', b => b.eq('active', true).order('name').order('size_mm')),
    fetchAll('purchase_orders', b => b.order('created_at', { ascending: false })),
  ]);
  const short = s => s.stock_pct !== null && s.stock_pct < 50;          // RED + ORANGE
  const suggest = s => s.max_capacity > 0 ? Math.max(0, s.max_capacity - s.available) : 0;
  const state = {};                                                     // id -> {on, qty, sup}
  stock.forEach(s => { state[s.id] = { on: short(s) && suggest(s) > 0, qty: suggest(s), sup: matById(s.id)?.supplier_id || '' }; });
  el.innerHTML = `
  ${S.suppliers.length ? '' : `<div class="min-alert">પહેલાં <a href="#/vendors">Vendors (વેપારી)</a> પેજમાં તમારા વેપારી અને WhatsApp નંબર ઉમેરો.</div>`}
  <div class="panel"><div class="panel-head"><h3>1. શું મંગાવવું છે?</h3>
      <label class="inline"><input type="checkbox" id="oAll"> બધા material બતાવો</label></div>
    <p class="sub">લાલ અને ઓરેન્જ (ખૂટતા) material આપમેળે પસંદ થયા છે. જથ્થો = Max Capacity − હાલનો સ્ટોક. જથ્થો અને વેપારી બદલી શકો છો.</p>
    <div id="oTable"></div></div>
  <div class="panel"><h3>2. વેપારી પ્રમાણે ઓર્ડર – WhatsApp પર મોકલો</h3><p class="sub">📲 બટન દબાવો એટલે WhatsApp ખુલશે અને મેસેજ લખાયેલો હશે. ત્યાં <b>Send</b> દબાવો.</p>
    <div id="oCards"></div></div>
  <div class="panel"><div class="panel-head"><h3>મોકલેલા ઓર્ડર (Order History)</h3>${exportButtons('poh')}</div><div id="oHist"></div></div>`;

  const drawTable = () => {
    const all = $('#oAll').checked;
    const list = stock.filter(s => all || short(s) || state[s.id].on);
    $('#oTable').innerHTML = list.length ? `<div class="table-wrap"><table><thead><tr><th></th><th>Material</th><th>Size</th><th class="num">હાલ સ્ટોક</th><th class="num">Max</th><th>Indicator</th><th class="num">મંગાવવાનો જથ્થો</th><th>Vendor</th></tr></thead><tbody>
      ${list.map(s => { const st = state[s.id]; return `<tr>
        <td><input type="checkbox" data-on="${s.id}" ${st.on ? 'checked' : ''}></td>
        <td>${esc(s.name)}</td><td>${size(s.size_mm)}</td><td class="num">${fmt(s.available)}</td><td class="num">${s.max_capacity ? fmt(s.max_capacity) : '—'}</td>
        <td><span class="pill dot c-${colorOf(s.stock_pct)}">${s.stock_pct === null ? '—' : s.stock_pct + '%'}</span></td>
        <td class="num"><input type="number" min="1" step="1" data-qty="${s.id}" value="${st.qty || ''}" style="width:110px"></td>
        <td><select data-sup="${s.id}">${supplierOptions(st.sup)}</select></td></tr>`; }).join('')}
      </tbody></table></div>` : '<div class="table-wrap"><div class="empty">કોઈ material ખૂટતું નથી 👍 – "બધા material બતાવો" થી જાતે પસંદ કરી શકો.</div></div>';
    $$('[data-on]', el).forEach(i => i.onchange = () => { state[i.dataset.on].on = i.checked; drawCards(); });
    $$('[data-qty]', el).forEach(i => i.oninput = () => { state[i.dataset.qty].qty = Math.trunc(n(i.value)); if (state[i.dataset.qty].qty > 0) { state[i.dataset.qty].on = true; $(`[data-on="${i.dataset.qty}"]`, el).checked = true; } drawCards(); });
    $$('[data-sup]', el).forEach(i => i.onchange = () => { state[i.dataset.sup].sup = i.value; drawCards(); });
    drawCards();
  };

  const buildMessage = (sup, items, orderNo) => {
    const lines = items.map((it, i) => `${i + 1}. ${it.material} – ${size(it.size_mm)} – ${fmt(it.qty)} નંગ`).join('\n');
    return `નમસ્તે ${sup.contact_person || sup.name} 🙏\n\n*${CFG.companyName}* તરફથી ઓર્ડર:\n\n${lines}\n\nકૃપા કરીને માલ ક્યારે મળશે તે જણાવશો.\nધન્યવાદ 🙏\n\nOrder No: ${orderNo} · તારીખ: ${dmy(today())}`;
  };

  const drawCards = () => {
    const picked = stock.filter(s => state[s.id].on && state[s.id].qty > 0);
    const groups = {};
    picked.forEach(s => { const k = state[s.id].sup || 'none'; (groups[k] ||= []).push(s); });
    const keys = Object.keys(groups).sort((a, b) => (a === 'none') - (b === 'none'));
    $('#oCards').innerHTML = keys.length ? `<div class="order-cards">${keys.map(k => {
      const sup = supById(k), items = groups[k];
      return `<div class="order-card ${sup ? '' : 'warn'}"><div class="oc-head"><b>${sup ? '🏪 ' + esc(sup.name) : '⚠️ વેપારી પસંદ કર્યો નથી'}</b>${sup ? `<span class="muted small">📱 ${esc(sup.whatsapp)}</span>` : ''}</div>
        <ul>${items.map(s => `<li>${esc(s.name)} – ${size(s.size_mm)} – <b>${fmt(state[s.id].qty)}</b> નંગ</li>`).join('')}</ul>
        ${sup ? `<button class="btn primary wa" data-send="${k}">📲 WhatsApp પર મોકલો</button>` : '<p class="small muted">ઉપરના ટેબલમાં Vendor પસંદ કરો.</p>'}</div>`;
    }).join('')}</div>` : '<div class="empty">ઉપરના ટેબલમાંથી material પસંદ કરો.</div>';
    $$('[data-send]', el).forEach(b => b.onclick = () => sendOrder(b.dataset.send, groups[b.dataset.send], b));
  };

  const sendOrder = async (supId, items, btn) => {
    const sup = supById(supId);
    const win = window.open('', '_blank');                  // open now so the browser does not block it
    btn.disabled = true;
    try {
      const its = items.map(s => ({ material_id: s.id, material: s.name, size_mm: normSize(s.size_mm), qty: state[s.id].qty }));
      const [row] = await q(sb.from('purchase_orders').insert({ supplier_id: sup.id, supplier_name: sup.name, whatsapp: sup.whatsapp, items: its, message: '-' }).select());
      const msg = buildMessage(sup, its, row.order_no);
      await q(sb.from('purchase_orders').update({ message: msg }).eq('id', row.id)).catch(() => {});
      const url = waLink(sup.whatsapp, msg);
      if (win) win.location.href = url; else location.href = url;
      toast(`${row.order_no} – ${sup.name} ને WhatsApp ખુલ્યું`, 'ok');
      items.forEach(s => { state[s.id].on = false; });
      orders.unshift({ ...row, message: msg }); drawTable(); drawHist();
    } catch (e) { if (win) win.close(); toast(errMsg(e), 'err'); }
    finally { btn.disabled = false; }
  };

  const histCols = [{ k: 'order_no', l: 'Order No' }, { k: 'order_date', l: 'Date', f: 'date' }, { k: 'supplier_name', l: 'Vendor' }, { k: 'whatsapp', l: 'WhatsApp' },
    { k: 'items', l: 'Items', f: v => esc((v || []).map(i => `${i.material} ${size(i.size_mm)} × ${fmt(i.qty)}`).join(', ')), x: v => (v || []).map(i => `${i.material} ${size(i.size_mm)} x ${i.qty}`).join(', ') },
    { k: 'created_by', l: 'User' },
    { k: 'id', l: '', noExport: 1, f: (v, r) => `<a class="btn small" target="_blank" rel="noopener" href="${waLink(r.whatsapp, r.message)}">📲 ફરી મોકલો</a>` }];
  const drawHist = () => { $('#oHist').innerHTML = table(histCols, orders, { foot: false, empty: 'હજુ કોઈ ઓર્ડર મોકલ્યો નથી' }); };
  bindExport(el, 'poh', () => ({ title: 'WhatsApp Order History', cols: histCols, rows: orders }));
  $('#oAll').onchange = drawTable;
  drawTable(); drawHist();
};

/* =====================================================================
   MATERIAL IN-STOCK (purchase) & OUT-STOCK
   ===================================================================== */
PAGES['stock-in'] = async (el) => {
  await loadMasters();
  const stock = await fetchAll('v_material_stock');
  const list = await fetchAll('purchases', b => b.order('created_at', { ascending: false }), '*, materials(name,size_mm)');
  el.innerHTML = `
  <div class="panel"><h3>Material Purchase (In-Stock)</h3><p class="sub">Purchased pieces are added to Available Company Stock.</p>
    <form id="pForm"><div class="form-grid">
      <label>Purchase Date *<input name="date" type="date" required value="${today()}"></label>
      <label>Material & Size *<select name="material_id" required>${materialOptions()}</select></label>
      <label>Party Name *<input name="party" required list="parties"></label>
      <label>Bill No.<input name="bill"></label>
      <label>Quantity (Pieces) *<input name="qty" type="number" min="1" step="1" required></label>
      <label>Rate per Piece (₹)<input name="rate" type="number" min="0" step="0.0001" value="0"></label>
      <label>Remarks<input name="remarks"></label>
      <label>Current Available<input id="pAvail" readonly></label>
    </div>
    <datalist id="parties">${[...new Set([...S.suppliers.map(x => x.name), ...list.map(p => p.party_name)].filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    <div class="form-actions"><button class="btn primary">Save Purchase</button></div></form></div>
  <div class="panel"><div class="panel-head"><h3>Purchase Entries</h3>${exportButtons('pur')}</div><div id="pTable"></div></div>`;
  const f = $('#pForm');
  f.elements.material_id.onchange = () => { const s = stock.find(x => x.id === Number(f.elements.material_id.value)); $('#pAvail').value = s ? fmt(s.available) + ' pcs' : ''; if (s) f.elements.rate.value = s.rate_per_piece; };
  f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(f);
    const no = await rpc('add_purchase', { p_date: d.date, p_material_id: Number(d.material_id), p_party: d.party, p_bill_no: d.bill || null, p_qty: Math.trunc(n(d.qty)), p_rate: n(d.rate), p_remarks: d.remarks || null });
    toast(`Purchase saved: ${no}`, 'ok'); route();
  }); };
  const rows = list.map(p => ({ ...p, material: p.materials?.name, size_mm: p.materials?.size_mm, amount: n(p.qty) * n(p.rate) }));
  const cols = [{ k: 'txn_no', l: 'Txn ID' }, { k: 'purchase_date', l: 'Date', f: 'date' }, { k: 'party_name', l: 'Party' }, { k: 'bill_no', l: 'Bill' },
    { k: 'material', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'qty', l: 'Pieces', f: 'num', total: 1 },
    { k: 'rate', l: 'Rate', f: 'money' }, { k: 'amount', l: 'Amount', f: 'money', total: 1 }, { k: 'created_by', l: 'User' }, { k: 'remarks', l: 'Remarks' },
    ...(S.isAdmin ? [{ k: 'id', l: '', noExport: 1, f: v => `<button class="btn small danger" data-del="${v}">Delete</button>` }] : [])];
  $('#pTable').innerHTML = table(cols, rows);
  bindExport(el, 'pur', () => ({ title: 'Material Purchase Report', cols, rows }));
  bindDelete(el, 'purchase');
};

PAGES['stock-out'] = async (el) => {
  await loadMasters();
  const stock = await fetchAll('v_material_stock');
  const list = await fetchAll('stock_outs', b => b.order('created_at', { ascending: false }), '*, materials(name,size_mm)');
  el.innerHTML = `
  <div class="panel"><h3>Material Out-Stock (general)</h3><p class="sub">For material going out other than to a team member (damage, sale, sample…). For team members use <a href="#/issue">Material Issue</a>.</p>
    <form id="oForm"><div class="form-grid">
      <label>Date *<input name="date" type="date" required value="${today()}"></label>
      <label>Material & Size *<select name="material_id" required>${materialOptions()}</select></label>
      <label>Quantity (Pieces) *<input name="qty" type="number" min="1" step="1" required></label>
      <label>Purpose *<input name="purpose" required placeholder="Damage / Sale / Sample"></label>
      <label>Remarks<input name="remarks"></label>
      <label>Current Available<input id="oAvail" readonly></label>
    </div><div class="form-actions"><button class="btn primary">Save Out-Stock</button></div></form></div>
  <div class="panel"><div class="panel-head"><h3>Out-Stock Entries</h3>${exportButtons('out')}</div><div id="oTable"></div></div>`;
  const f = $('#oForm');
  f.elements.material_id.onchange = () => { const s = stock.find(x => x.id === Number(f.elements.material_id.value)); $('#oAvail').value = s ? fmt(s.available) + ' pcs' : ''; f.elements.qty.max = s ? s.available : ''; };
  f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(f);
    const no = await rpc('add_stock_out', { p_date: d.date, p_material_id: Number(d.material_id), p_qty: Math.trunc(n(d.qty)), p_purpose: d.purpose, p_remarks: d.remarks || null });
    toast(`Out-stock saved: ${no}`, 'ok'); route();
  }); };
  const rows = list.map(p => ({ ...p, material: p.materials?.name, size_mm: p.materials?.size_mm }));
  const cols = [{ k: 'txn_no', l: 'Txn ID' }, { k: 'out_date', l: 'Date', f: 'date' }, { k: 'material', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' },
    { k: 'qty', l: 'Pieces', f: 'num', total: 1 }, { k: 'purpose', l: 'Purpose' }, { k: 'created_by', l: 'User' }, { k: 'remarks', l: 'Remarks' },
    ...(S.isAdmin ? [{ k: 'id', l: '', noExport: 1, f: v => `<button class="btn small danger" data-del="${v}">Delete</button>` }] : [])];
  $('#oTable').innerHTML = table(cols, rows);
  bindExport(el, 'out', () => ({ title: 'Material Out-Stock Report', cols, rows }));
  bindDelete(el, 'stock_out');
};

function bindDelete(el, type) {
  $$('[data-del]', el).forEach(b => b.onclick = () => busy(b, async () => {
    if (!confirm('Delete this entry? Stock will be recalculated.')) return;
    await rpc('delete_txn', { p_type: type, p_id: Number(b.dataset.del) });
    toast('Entry deleted', 'ok'); route();
  }));
}

/* =====================================================================
   TEAM MEMBER MASTER
   ===================================================================== */
PAGES.team = async (el) => {
  await loadMasters();
  el.innerHTML = `
  <div class="panel"><h3 id="tmTitle">Add Team Member</h3>
    <form id="tmForm"><input type="hidden" name="id"><div class="form-grid">
      <label>Employee ID *<input name="emp_code" required placeholder="E001"></label>
      <label>Employee Name *<input name="name" required></label>
      <label>Mobile Number<input name="mobile" type="tel" pattern="[0-9+ ]{10,15}" placeholder="10 digits"></label>
      <label>Branch / Unit Name *<input name="branch" required list="branches"></label>
      <label>Joining Date<input name="joining_date" type="date"></label>
      <label>Status<select name="status"><option>Active</option><option>Inactive</option></select></label>
    </div>
    <datalist id="branches">${branchList().map(b => `<option value="${esc(b)}">`).join('')}</datalist>
    <div class="form-actions"><button class="btn primary">Save Team Member</button><button class="btn" type="reset" id="tmReset">Clear</button></div></form></div>
  <div class="panel"><div class="panel-head"><h3>Team Members (${S.members.length})</h3><input id="tmSearch" placeholder="Search…" style="max-width:220px">${exportButtons('tm')}</div><div id="tmTable"></div></div>`;
  const cols = [{ k: 'emp_code', l: 'Emp ID' }, { k: 'name', l: 'Name' }, { k: 'mobile', l: 'Mobile' }, { k: 'branch', l: 'Branch / Unit' },
    { k: 'joining_date', l: 'Joining Date', f: 'date' },
    { k: 'status', l: 'Status', f: v => `<span class="pill ${v === 'Active' ? 'on' : 'off'}">${v}</span>`, x: v => v },
    { k: 'id', l: '', noExport: 1, f: (v, r) => `<div class="row-actions"><button class="btn small" data-edit="${v}">Edit</button><button class="btn small" data-toggle="${v}">${r.status === 'Active' ? 'Deactivate' : 'Activate'}</button><a class="btn small" href="#/accounts/${v}">Account</a></div>` }];
  let rows = S.members;
  const draw = () => {
    const s = $('#tmSearch').value.toLowerCase();
    rows = S.members.filter(m => !s || `${m.emp_code} ${m.name} ${m.mobile || ''} ${m.branch || ''}`.toLowerCase().includes(s));
    $('#tmTable').innerHTML = table(cols, rows, { foot: false });
    $$('[data-edit]', el).forEach(b => b.onclick = () => {
      const m = memById(b.dataset.edit), f = $('#tmForm');
      Object.entries(m).forEach(([k, v]) => { if (f.elements[k]) f.elements[k].value = v ?? ''; });
      $('#tmTitle').textContent = 'Edit Team Member: ' + m.name; window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    $$('[data-toggle]', el).forEach(b => b.onclick = () => busy(b, async () => {
      const m = memById(b.dataset.toggle);
      await q(sb.from('team_members').update({ status: m.status === 'Active' ? 'Inactive' : 'Active' }).eq('id', m.id));
      toast(`${m.name} is now ${m.status === 'Active' ? 'Inactive' : 'Active'}`, 'ok'); route();
    }));
  };
  $('#tmSearch').oninput = draw; draw();
  bindExport(el, 'tm', () => ({ title: 'Team Members', cols, rows }));
  $('#tmReset').onclick = () => { $('#tmForm').elements.id.value = ''; $('#tmTitle').textContent = 'Add Team Member'; };
  $('#tmForm').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(e.target);
    const rec = { emp_code: d.emp_code.toUpperCase(), name: d.name, mobile: d.mobile || null, branch: d.branch, joining_date: d.joining_date || null, status: d.status };
    if (d.id) await q(sb.from('team_members').update(rec).eq('id', d.id)); else await q(sb.from('team_members').insert(rec));
    toast('Team member saved', 'ok'); route();
  }); };
};

/* =====================================================================
   MATERIAL ISSUE – TEAM MEMBER (multiple materials per entry)
   ===================================================================== */
PAGES.issue = async (el) => {
  await loadMasters();
  const stock = await fetchAll('v_material_stock');
  const avail = id => stock.find(s => s.id === Number(id))?.available ?? 0;
  const items = await fetchAll('v_issue_items', b => b.order('created_at', { ascending: false }));
  el.innerHTML = `
  <div class="panel"><h3>Material Issue Entry – Team Member</h3><p class="sub">A unique Issue Number is generated automatically. Stock is reduced immediately.</p>
    <form id="iForm"><div class="form-grid">
      <label>Issue Date *<input name="date" type="date" required value="${today()}"></label>
      <label>Team Member Name *<select name="member_id" required>${memberOptions()}</select></label>
      <label>Employee ID<input id="iEmp" readonly></label>
      <label>Branch / Unit<input id="iBranch" readonly></label>
      <label>Design Number (Optional)<input name="design_no" list="designList"></label>
      <label>Remarks<input name="remarks"></label>
    </div>${designDatalist()}
    <h3 style="margin-top:8px">Materials</h3>
    <div class="lines" id="iLines"></div>
    <div class="form-actions"><button type="button" class="btn" id="addLine">+ Add another material</button><button class="btn primary">Save Issue</button></div></form></div>
  <div class="panel"><div class="panel-head"><h3>Recent Issues</h3><input id="iSearch" placeholder="Search issue no / member / material" style="max-width:280px">${exportButtons('iss')}</div><div id="iTable"></div></div>`;
  const f = $('#iForm');
  f.elements.member_id.onchange = () => { const m = memById(f.elements.member_id.value); $('#iEmp').value = m?.emp_code || ''; $('#iBranch').value = m?.branch || ''; };
  const addLine = () => {
    const d = document.createElement('div'); d.className = 'line';
    d.innerHTML = `<label>Material Name & Size (MM)<select class="lm" required>${materialOptions()}</select></label>
      <label>Issued Qty (Pieces)<input class="lq" type="number" min="1" step="1" required></label>
      <div class="avail">Available: —</div><button type="button" class="x-btn" title="Remove">✕</button>`;
    $('.lm', d).onchange = () => { $('.avail', d).textContent = 'Available: ' + fmt(avail($('.lm', d).value)) + ' pcs'; $('.lq', d).max = avail($('.lm', d).value); };
    $('.x-btn', d).onclick = () => { if ($$('.line', f).length > 1) d.remove(); };
    $('#iLines').appendChild(d);
    enhanceSelect($('.lm', d));
  };
  $('#addLine').onclick = addLine; addLine();
  f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(f);
    const lines = $$('.line', f).map(l => ({ material_id: Number($('.lm', l).value), qty: Math.trunc(n($('.lq', l).value)) })).filter(x => x.material_id && x.qty > 0);
    const tot = {}; lines.forEach(l => tot[l.material_id] = (tot[l.material_id] || 0) + l.qty);
    for (const [id, qy] of Object.entries(tot)) if (qy > avail(id)) throw new Error(`Not enough stock for ${matLabel(matById(id))}: available ${avail(id)}, requested ${qy}`);
    const no = await rpc('create_issue', { p_date: d.date, p_member_id: Number(d.member_id), p_design_no: d.design_no || null, p_remarks: d.remarks || null, p_items: lines });
    toast(`Issue saved: ${no}`, 'ok');
    await route();
    openModal(`<h3>Issue saved</h3><p>Issue Number: <b>${esc(no)}</b></p><div class="form-actions"><button class="btn primary" id="slipNow">Print Issue Slip</button><button class="btn" data-close>Close</button></div>`);
    $('#slipNow').onclick = () => { printIssueSlip(no); closeModal(); };
  }); };

  const cols = [{ k: 'issue_no', l: 'Issue No' }, { k: 'issue_date', l: 'Date', f: 'date' }, { k: 'member_name', l: 'Team Member' }, { k: 'emp_code', l: 'Emp ID' },
    { k: 'branch', l: 'Branch' }, { k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'issued', l: 'Issued', f: 'num', total: 1 },
    { k: 'used', l: 'Used', f: 'num', total: 1 }, { k: 'returned', l: 'Returned', f: 'num', total: 1 }, { k: 'pending', l: 'Pending', f: 'num', total: 1 },
    { k: 'returned', l: 'Return %', f: (v, r) => r.issued ? (v / r.issued * 100).toFixed(1) + '%' : '—', x: (v, r) => r.issued ? +(v / r.issued * 100).toFixed(1) : '', numeric: 1 },
    { k: 'design_no', l: 'Design' }, { k: 'created_by', l: 'User' },
    { k: 'issue_id', l: '', noExport: 1, f: (v, r) => `<div class="row-actions">${r.pending > 0 ? `<a class="btn small" href="#/return/${r.member_id}">↩ Return</a>` : '<span class="pill on">પૂરો</span>'}<button class="btn small" data-slip="${esc(r.issue_no)}">Slip</button>${S.isAdmin ? `<button class="btn small danger" data-del="${v}">Delete</button>` : ''}</div>` }];
  let rows = items;
  const draw = () => {
    const s = $('#iSearch').value.toLowerCase();
    rows = items.filter(r => !s || `${r.issue_no} ${r.member_name} ${r.emp_code} ${r.material_name} ${r.design_no || ''}`.toLowerCase().includes(s));
    $('#iTable').innerHTML = table(cols, rows);
    $$('[data-slip]', el).forEach(b => b.onclick = () => printIssueSlip(b.dataset.slip));
    bindDelete(el, 'issue');
  };
  $('#iSearch').oninput = draw; draw();
  bindExport(el, 'iss', () => ({ title: 'Material Issue Report', cols, rows }));
};

async function printIssueSlip(issueNo) {
  const win = window.open('', '_blank');
  if (!win) return toast('Allow pop-ups to print the slip', 'err');
  win.document.write('Loading…');
  const rows = await q(sb.from('v_issue_items').select('*').eq('issue_no', issueNo));
  if (!rows.length) { win.close(); return; }
  const r = rows[0];
  exportPDF(`Material Issue Slip – ${issueNo}`,
    [{ k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size (MM)', f: 'size' }, { k: 'issued', l: 'Issued Pieces', f: 'num', total: 1 }],
    rows, `Date: ${dmy(r.issue_date)} · Team Member: ${r.member_name} (${r.emp_code}) · Branch: ${r.branch || '-'} · Design: ${r.design_no || '-'} · Issued by: ${r.created_by}`, win);
}

/* pending issue lines of a member (used by Return & Consumption) */
async function pendingLines(memberId) {
  return q(sb.from('v_issue_items').select('*').eq('member_id', memberId).gt('pending', 0).order('issue_date').order('issue_no'));
}

/* =====================================================================
   MATERIAL RETURN ENTRY
   ===================================================================== */
PAGES.return = async (el, arg) => {
  await loadMasters();
  const recent = await fetchAll('v_returns', b => b.order('created_at', { ascending: false }));
  el.innerHTML = `
  <div class="panel"><h3>Material Return Entry – પ્રોડક્ટ બન્યા પછી</h3>
    <p class="sub">કારીગર પાસેથી <b>પાછું આવેલું material</b> નાખો – તે સ્ટોકમાં ઉમેરાશે. <b>"Issue પૂરો કરો"</b> ✓ રાખશો તો <b>બાકીનું આપમેળે "પ્રોડક્ટમાં વપરાયું"</b> ગણાશે અને Issue બંધ થઈ જશે (અલગ Consumption entry કરવાની જરૂર નથી).</p>
    <form id="rForm"><div class="form-grid">
      <label>Return Date *<input name="date" type="date" required value="${today()}"></label>
      <label>Team Member Name *<select name="member_id" required>${memberOptions(arg || '', { activeOnly: false })}</select></label>
      <label>Remarks<input name="remarks"></label>
    </div>
    <div id="rLines" class="muted">કારીગર પસંદ કરો – તેની પાસે બાકી material દેખાશે.</div>
    <div id="rSum" class="calc-box"></div>
    <div class="form-actions"><button class="btn primary">Save Return</button></div></form></div>
  <div class="panel"><div class="panel-head"><h3>Return Entries</h3>${exportButtons('ret')}</div><div id="rTable"></div></div>`;
  const f = $('#rForm');
  let lines = [];
  const recalc = () => {
    let tr = 0, tu = 0;
    $$('tr[data-line]', f).forEach(tr_ => {
      const l = lines.find(x => x.issue_item_id === Number(tr_.dataset.line));
      const q = Math.trunc(n($('.rq', tr_).value)), close = $('.rc', tr_).checked;
      const used = close ? Math.max(0, l.pending - q) : 0;
      const retPct = l.issued ? ((l.returned + q) / l.issued * 100) : 0;
      $('.ru', tr_).textContent = close ? fmt(used) : '—';
      $('.rp', tr_).textContent = retPct.toFixed(1) + '%';
      $('.rq', tr_).classList.toggle('bad-input', q > l.pending);
      tr += q; tu += used;
    });
    $('#rSum').innerHTML = lines.length ? `<div>કુલ પાછું આવ્યું (સ્ટોકમાં) <b>${fmt(tr)}</b></div><div>કુલ પ્રોડક્ટમાં વપરાયું <b>${fmt(tu)}</b></div>` : '';
  };
  const load = async () => {
    const id = f.elements.member_id.value; if (!id) { $('#rLines').innerHTML = ''; return; }
    lines = await pendingLines(id);
    $('#rLines').innerHTML = lines.length ? `<div class="table-wrap"><table><thead><tr>
      <th>Issue No</th><th>Date</th><th>Material</th><th>Size</th><th class="num">આપ્યું</th><th class="num">અગાઉ પાછું</th><th class="num">બાકી</th>
      <th class="num">હવે પાછું આવ્યું</th><th>Issue પૂરો કરો</th><th class="num">પ્રોડક્ટમાં વપરાયું</th><th class="num">Return %</th><th>Design No</th></tr></thead><tbody>
      ${lines.map(l => `<tr data-line="${l.issue_item_id}">
        <td>${esc(l.issue_no)}</td><td>${dmy(l.issue_date)}</td><td>${esc(l.material_name)}</td><td>${size(l.size_mm)}</td>
        <td class="num">${fmt(l.issued)}</td><td class="num">${fmt(l.returned)}</td><td class="num"><b>${fmt(l.pending)}</b></td>
        <td class="num"><input type="number" class="rq" min="0" max="${l.pending}" step="1" placeholder="0" style="width:100px"></td>
        <td><label class="inline"><input type="checkbox" class="rc" checked> હા</label></td>
        <td class="num ru">${fmt(l.pending)}</td><td class="num rp"></td>
        <td><b class="design-fixed" title="Issue વખતે નક્કી થયેલો – બદલી શકાય નહીં">${esc(l.design_no || '—')}</b></td></tr>`).join('')}
      </tbody></table></div>${designDatalist()}` : '<div class="empty">આ કારીગર પાસે કોઈ material બાકી નથી.</div>';
    $$('.rq, .rc', f).forEach(i => i.addEventListener('input', recalc));
    $$('.rc', f).forEach(i => i.addEventListener('change', recalc));
    $$('.rq', f).forEach(i => i.addEventListener('focus', () => i.select()));
    recalc();
  };
  f.elements.member_id.onchange = load;
  if (arg) load();
  f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(f);
    const ent = $$('tr[data-line]', f).map(tr => {
      const l = lines.find(x => x.issue_item_id === Number(tr.dataset.line));
      return { l, qty: Math.trunc(n($('.rq', tr).value)), close: $('.rc', tr).checked };
    }).filter(x => x.qty > 0 || x.close);
    if (!ent.length) throw new Error('ઓછામાં ઓછી એક લાઇનમાં પાછું આવેલું નાખો અથવા "Issue પૂરો કરો" ✓ કરો');
    const bad = ent.find(x => x.qty > x.l.pending); if (bad) throw new Error(`${bad.l.issue_no}: પાછું ${bad.qty} છે, પણ બાકી ફક્ત ${bad.l.pending} છે`);
    const closing = ent.filter(x => x.close);
    if (closing.length && !confirm(`${closing.length} Issue લાઇન પૂરી થશે. બાકીનું "પ્રોડક્ટમાં વપરાયું" ગણાશે. આગળ વધવું છે?`)) return;
    const nos = [];
    for (const x of ent) nos.push(await rpc('settle_issue_line', { p_date: d.date, p_issue_item_id: x.l.issue_item_id, p_return_qty: x.qty, p_close: x.close, p_design_no: null, p_remarks: d.remarks || null }));
    toast(`Saved: ${nos.filter(v => v !== 'CLOSED').join(', ') || 'Issue પૂરો'}`, 'ok'); route();
  }); };
  const cols = [{ k: 'txn_no', l: 'Txn ID' }, { k: 'return_date', l: 'Return Date', f: 'date' }, { k: 'member_name', l: 'Team Member' }, { k: 'emp_code', l: 'Emp ID' },
    { k: 'issue_no', l: 'Issue Number' }, { k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'qty', l: 'Return Qty', f: 'num', total: 1 },
    { k: 'branch', l: 'Branch' }, { k: 'created_by', l: 'User' }, { k: 'remarks', l: 'Remarks' },
    ...(S.isAdmin ? [{ k: 'id', l: '', noExport: 1, f: v => `<button class="btn small danger" data-del="${v}">Delete</button>` }] : [])];
  $('#rTable').innerHTML = table(cols, recent);
  bindExport(el, 'ret', () => ({ title: 'Material Return Report', cols, rows: recent }));
  bindDelete(el, 'return');
};

/* =====================================================================
   TEAM MEMBER MATERIAL ACCOUNT
   ===================================================================== */
PAGES.accounts = async (el, arg) => {
  await loadMasters();
  const acct = await fetchAll('v_member_account', b => b.order('member_name').order('material_name').order('size_mm'));
  el.innerHTML = `
  <div class="panel"><div class="filters">
    <label>Team Member<select id="aMem">${memberOptions(arg || '', { activeOnly: false, placeholder: 'All team members (summary)' })}</select></label>
  </div><p class="muted small">Pending Material = Total Issued − Actual Used − Returned</p></div>
  <div id="aBody"></div>`;
  const body = $('#aBody');
  const draw = async () => {
    const id = $('#aMem').value;
    if (!id) {
      const by = {};
      acct.forEach(a => { const m = by[a.member_id] ||= { member_id: a.member_id, emp_code: a.emp_code, member_name: a.member_name, branch: a.branch, issued: 0, used: 0, returned: 0, pending: 0 }; m.issued += a.issued; m.used += a.used; m.returned += a.returned; m.pending += a.pending; });
      const rows = Object.values(by);
      const cols = [{ k: 'emp_code', l: 'Emp ID' }, { k: 'member_name', l: 'Team Member' }, { k: 'branch', l: 'Branch' }, { k: 'issued', l: 'Total Issued', f: 'num', total: 1 },
        { k: 'used', l: 'Actual Used', f: 'num', total: 1 }, { k: 'returned', l: 'Returned', f: 'num', total: 1 }, { k: 'pending', l: 'Pending', f: 'num', total: 1 },
        { k: 'member_id', l: '', noExport: 1, f: v => `<a class="btn small" href="#/accounts/${v}">Open</a>` }];
      body.innerHTML = `<div class="panel"><div class="panel-head"><h3>All Team Member Accounts</h3>${exportButtons('acs')}</div>${table(cols, rows, { empty: 'No material issued yet' })}</div>`;
      bindExport(body, 'acs', () => ({ title: 'Team Member Material Summary', cols, rows }));
      return;
    }
    const m = memById(id);
    const mine = acct.filter(a => a.member_id === Number(id));
    const [lines, cons] = await Promise.all([
      q(sb.from('v_issue_items').select('*').eq('member_id', id).order('issue_date', { ascending: false })),
      q(sb.from('v_consumptions').select('*').eq('member_id', id).order('cons_date', { ascending: false })),
    ]);
    const c1 = [{ k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'issued', l: 'Material Issued', f: 'num', total: 1 }, { k: 'used', l: 'Material Used', f: 'num', total: 1 },
      { k: 'returned', l: 'Material Returned', f: 'num', total: 1 }, { k: 'pending', l: 'Pending Material', f: v => `<b>${fmt(v)}</b>`, numeric: 1, total: 1 }];
    const c2 = [{ k: 'issue_no', l: 'Issue No' }, { k: 'issue_date', l: 'Date', f: 'date' }, { k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' },
      { k: 'issued', l: 'Issued', f: 'num', total: 1 }, { k: 'used', l: 'Used', f: 'num', total: 1 }, { k: 'returned', l: 'Returned', f: 'num', total: 1 }, { k: 'pending', l: 'Pending', f: 'num', total: 1 }, { k: 'design_no', l: 'Design' }];
    const c3 = [{ k: 'cons_date', l: 'Date', f: 'date' }, { k: 'design_no', l: 'Design No' }, { k: 'design_name', l: 'Design Name' }, { k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' },
      { k: 'qty', l: 'Used', f: 'num', total: 1 }, { k: 'cost', l: 'Cost', f: 'money', total: 1 }, { k: 'issue_no', l: 'Issue No' }];
    body.innerHTML = `
      <div class="summary-cards">
        <div class="stat"><div class="k">Employee</div><div class="v" style="font-size:16px">${esc(m.name)}</div><div class="s">${esc(m.emp_code)} · ${esc(m.branch || '')} · ${esc(m.status)}</div></div>
        <div class="stat"><div class="k">Material Issued</div><div class="v">${fmt(sum(mine, 'issued'))}</div></div>
        <div class="stat"><div class="k">Material Used</div><div class="v">${fmt(sum(mine, 'used'))}</div></div>
        <div class="stat"><div class="k">Material Returned</div><div class="v">${fmt(sum(mine, 'returned'))}</div></div>
        <div class="stat ${sum(mine, 'pending') ? 'alert' : ''}"><div class="k">Pending Material</div><div class="v">${fmt(sum(mine, 'pending'))}</div></div>
      </div>
      <div class="panel"><div class="panel-head"><h3>Material Account – ${esc(m.name)}</h3>${exportButtons('a1')}</div>${table(c1, mine, { empty: 'No material issued to this member' })}</div>
      <div class="panel"><div class="panel-head"><h3>Issue-wise Detail</h3>${exportButtons('a2')}</div>${table(c2, lines)}</div>
      <div class="panel"><div class="panel-head"><h3>Design-wise Usage by ${esc(m.name)}</h3>${exportButtons('a3')}</div>${table(c3, cons, { empty: 'No consumption entered' })}</div>`;
    const sub = `Employee: ${m.name} (${m.emp_code}) · Branch: ${m.branch || '-'}`;
    bindExport(body, 'a1', () => ({ title: 'Employee-wise Material Report', cols: c1, rows: mine, subtitle: sub }));
    bindExport(body, 'a2', () => ({ title: 'Employee Issue-wise Detail', cols: c2, rows: lines, subtitle: sub }));
    bindExport(body, 'a3', () => ({ title: 'Employee Design-wise Usage', cols: c3, rows: cons, subtitle: sub }));
  };
  $('#aMem').onchange = () => { location.hash = '#/accounts' + ($('#aMem').value ? '/' + $('#aMem').value : ''); };
  await draw();
};

/* =====================================================================
   DESIGN-WISE MATERIAL USAGE REPORT
   ===================================================================== */
function designAggregate(cons, returnsByItem) {
  const g = {};
  cons.forEach(c => {
    const key = [c.design_no, c.material_id, c.member_id, c.branch].join('|');
    const r = g[key] ||= { design_no: c.design_no, design_name: c.design_name, material_name: c.material_name, size_mm: c.size_mm, member_name: c.member_name, emp_code: c.emp_code, branch: c.branch, used: 0, cost: 0, _items: new Set(), issued: 0, returned: 0 };
    r.used += n(c.qty); r.cost += n(c.cost);
    if (!r._items.has(c.issue_item_id)) { r._items.add(c.issue_item_id); r.issued += n(c.line_issued); r.returned += n(returnsByItem[c.issue_item_id]); }
    if (!r.design_name && c.design_name) r.design_name = c.design_name;
  });
  return Object.values(g).sort((a, b) => a.design_no.localeCompare(b.design_no) || a.material_name.localeCompare(b.material_name) || cmpSize(a.size_mm, b.size_mm));
}
const designCols = [{ k: 'design_no', l: 'Design Number' }, { k: 'design_name', l: 'Design Name' }, { k: 'material_name', l: 'Material Name' }, { k: 'size_mm', l: 'Material Size', f: 'size' },
  { k: 'issued', l: 'Total Issued Qty', f: 'num', total: 1 }, { k: 'used', l: 'Actual Used Qty', f: 'num', total: 1 }, { k: 'returned', l: 'Returned Qty', f: 'num', total: 1 },
  { k: 'cost', l: 'Total Material Cost', f: 'money', total: 1 }, { k: 'member_name', l: 'Team Member' }, { k: 'branch', l: 'Branch / Unit' }];

/* =====================================================================
   BUSINESS ADVISOR – alerts found from the data (free, exact) + AI advice and daily tips
   ===================================================================== */
const daysAgo = d => d ? Math.floor((Date.parse(today()) - Date.parse(String(d).slice(0, 10))) / 864e5) : null;
async function advisorCompute() {
  const [set, stock, ledger, items, members, purch, cons, dis] = await Promise.all([
    q(sb.from('advisor_settings').select('*').eq('id', 1)).then(r => r[0] || {}),
    fetchAll('v_material_stock', b => b.order('name').order('size_mm')),
    fetchAll('v_stock_ledger', b => b.order('txn_date'), 'material_id,txn_date,txn_type,qty_out,qty_used'),
    fetchAll('v_issue_items', b => b.order('issue_date'), 'issue_item_id,issue_no,issue_date,member_id,member_name,material_id,material_name,size_mm,issued,used,returned,pending,design_no'),
    fetchAll('team_members', b => b.order('name')),
    fetchAll('purchases', b => b.order('purchase_date').order('created_at'), 'material_id,purchase_date,rate,qty'),
    fetchAll('v_consumptions', b => b.gte('cons_date', new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10)), 'member_id,member_name,material_id,material_name,size_mm,design_no,qty,line_issued,issue_item_id'),
    fetchAll('advisor_dismissed'),
  ]);
  const S0 = { non_moving_days: 60, issue_open_days: 15, idle_member_days: 30, runout_days: 15, tips_per_day: 5, ...set };
  const mats = (await fetchAll('materials', b => b, 'id,created_at,supplier_id'));
  const created = Object.fromEntries(mats.map(m => [m.id, m.created_at])), supOf = Object.fromEntries(mats.map(m => [m.id, m.supplier_id]));
  const active = stock.filter(s => s.active), A = [];
  const lbl = s => `${s.name} ${size(s.size_mm)}`;
  // last outward movement & 30-day issue qty per material
  const lastOut = {}, issued30 = {}, since30 = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  ledger.forEach(l => { if (n(l.qty_out) > 0) { lastOut[l.material_id] = l.txn_date; if (l.txn_type === 'ISSUE' && l.txn_date >= since30) issued30[l.material_id] = (issued30[l.material_id] || 0) + n(l.qty_out); } });
  active.forEach(s => {
    const val = n(s.available) * n(s.avg_rate);
    // 1. non-moving
    const ref = lastOut[s.id] || created[s.id], d = daysAgo(ref);
    if (n(s.available) > 0 && d !== null && d >= S0.non_moving_days)
      A.push({ key: `nonmove:${s.id}`, cat: 'નોન-મૂવિંગ માલ', sev: 'orange', title: `${lbl(s)} – ${d} દિવસથી વપરાયું નથી`, detail: `${fmt(s.available)} પીસ પડ્યા છે, આશરે ${money(val)} ફસાયેલા છે.${lastOut[s.id] ? ' છેલ્લે ' + dmy(lastOut[s.id]) + ' ના રોજ બહાર ગયું.' : ' બન્યા પછી એક વાર પણ Issue નથી થયું.'}`, link: '#/history/' + s.id, value: val });
    // 2. overstock
    if (s.stock_pct !== null && n(s.stock_pct) > 100)
      A.push({ key: `over:${s.id}`, cat: 'વધારાનો સ્ટોક', sev: 'blue', title: `${lbl(s)} – Max કરતાં વધારે (${s.stock_pct}%)`, detail: `સ્ટોક ${fmt(s.available)} પીસ, Max Capacity ${fmt(s.max_capacity)}. વધારાના ${fmt(n(s.available) - n(s.max_capacity))} પીસમાં ${money((n(s.available) - n(s.max_capacity)) * n(s.avg_rate))} રોકાયેલા છે.`, link: '#/materials', value: (n(s.available) - n(s.max_capacity)) * n(s.avg_rate) });
    // 3. running out soon
    const perDay = (issued30[s.id] || 0) / 30;
    if (perDay > 0) {
      const left = Math.floor(n(s.available) / perDay);
      if (left <= S0.runout_days) A.push({ key: `runout:${s.id}:${today().slice(0, 7)}`, cat: 'જલ્દી ખૂટશે', sev: 'red', title: `${lbl(s)} – આશરે ${left} દિવસમાં ખૂટી જશે`, detail: `છેલ્લા 30 દિવસમાં રોજ સરેરાશ ${fmt(Math.round(perDay))} પીસ Issue થયા. સ્ટોક ${fmt(s.available)} પીસ બાકી.${supOf[s.id] ? '' : ' આ મટીરીયલમાં Main Vendor સેટ નથી.'}`, link: '#/order', value: 0 });
    }
  });
  // 4. purchase rate up
  const byMatP = {};
  purch.forEach(p => (byMatP[p.material_id] ||= []).push(p));
  Object.entries(byMatP).forEach(([id, list]) => {
    if (list.length < 2) return;
    const last = list[list.length - 1], prev = list.slice(0, -1), prevAvg = sum(prev, x => n(x.qty) * n(x.rate)) / Math.max(1, sum(prev, 'qty'));
    if (prevAvg > 0 && n(last.rate) > prevAvg * 1.05) { const s = stock.find(x => x.id === Number(id)); if (s) A.push({ key: `rate:${id}:${last.purchase_date}`, cat: 'ભાવ વધ્યો', sev: 'orange', title: `${lbl(s)} – ખરીદ ભાવ ${Math.round((n(last.rate) / prevAvg - 1) * 100)}% વધ્યો`, detail: `છેલ્લી ખરીદી (${dmy(last.purchase_date)}) ₹${n(last.rate)} માં, પહેલાંનો સરેરાશ ભાવ ₹${prevAvg.toFixed(4).replace(/\.?0+$/, '')}.`, link: '#/stock-in', value: 0 }); }
  });
  // 5. issues open too long
  items.filter(i => n(i.pending) > 0 && daysAgo(i.issue_date) >= S0.issue_open_days).forEach(i => {
    const s = stock.find(x => x.id === i.material_id);
    A.push({ key: `open:${i.issue_item_id}`, cat: 'લાંબા સમયથી બાકી', sev: 'red', title: `${i.member_name} – ${i.issue_no} ${daysAgo(i.issue_date)} દિવસથી ખુલ્લો`, detail: `${i.material_name} ${size(i.size_mm)}: ${fmt(i.pending)} પીસ બાકી (આશરે ${money(n(i.pending) * n(s?.avg_rate))}). Design ${i.design_no || '—'}.`, link: '#/return/' + i.member_id, value: n(i.pending) * n(s?.avg_rate) });
  });
  // 6. idle members
  const lastIssue = {}; items.forEach(i => lastIssue[i.member_id] = i.issue_date);
  members.filter(m => (m.status || 'Active') === 'Active').forEach(m => {
    const d = daysAgo(lastIssue[m.id] || m.joining_date || m.created_at);
    if (d !== null && d >= S0.idle_member_days) A.push({ key: `idle:${m.id}`, cat: 'નિષ્ક્રિય કારીગર', sev: 'blue', title: `${m.name} – ${d} દિવસથી કોઈ માલ Issue નથી થયો`, detail: lastIssue[m.id] ? `છેલ્લો Issue ${dmy(lastIssue[m.id])}.` : 'હજી એક પણ Issue નથી થયો.', link: '#/team', value: 0 });
  });
  // 7. unusual usage: member's used % for a material vs other members (last 90 days, closed lines)
  const um = {};
  cons.forEach(c => { const k = c.material_id; const x = (um[k] ||= {}); const y = (x[c.member_id] ||= { name: c.member_name, mat: `${c.material_name} ${size(c.size_mm)}`, used: 0, issued: 0, seen: new Set() }); y.used += n(c.qty); if (!y.seen.has(c.issue_item_id)) { y.seen.add(c.issue_item_id); y.issued += n(c.line_issued); } });
  Object.entries(um).forEach(([mid, byMem]) => {
    const list = Object.entries(byMem).filter(([, y]) => y.issued > 0); if (list.length < 2) return;
    const avg = sum(list, ([, y]) => y.used) / sum(list, ([, y]) => y.issued) * 100;
    list.forEach(([memId, y]) => { const pct = y.used / y.issued * 100; if (pct > avg + 15) A.push({ key: `usage:${mid}:${memId}:${today().slice(0, 7)}`, cat: 'અસામાન્ય વપરાશ', sev: 'orange', title: `${y.name} – ${y.mat} માં વપરાશ વધારે (${Math.round(pct)}%)`, detail: `બીજા કારીગરોનો સરેરાશ વપરાશ ${Math.round(avg)}% છે. છેલ્લા 90 દિવસ: આપ્યા ${fmt(y.issued)}, વપરાયા ${fmt(y.used)}. બગાડ કે ખોટી Return એન્ટ્રી ચકાસો.`, link: '#/accounts/' + memId, value: 0 }); });
  });
  // 8. incomplete master data
  const dq = [['rate', 'ભાવ (Rate) 0 છે', s => !n(s.rate_per_piece) && !n(s.avg_rate)], ['max', 'Max Capacity 0 છે (રંગ indicator નહીં ચાલે)', s => !n(s.max_capacity)], ['vendor', 'Main Vendor સેટ નથી (WhatsApp Order નહીં થાય)', s => !supOf[s.id]], ['cat', 'Category સેટ નથી', s => !s.category]];
  dq.forEach(([k, t, f]) => { const bad = active.filter(f); if (bad.length) A.push({ key: `data:${k}:${bad.length}`, cat: 'અધૂરો ડેટા', sev: 'grey', title: `${bad.length} મટીરીયલમાં ${t}`, detail: bad.slice(0, 8).map(lbl).join(', ') + (bad.length > 8 ? ` અને બીજા ${bad.length - 8}` : ''), link: '#/materials', value: 0 }); });
  // dismissed
  const td = today(), hide = new Set(dis.filter(d => d.until_date >= td).map(d => d.key));
  const shown = A.filter(a => !hide.has(a.key));
  const ORDER = { red: 0, orange: 1, blue: 2, grey: 3 };
  shown.sort((a, b) => ORDER[a.sev] - ORDER[b.sev] || b.value - a.value);
  const stats = { materials: active.length, stock_value_rs: Math.round(sum(active, s => n(s.available) * n(s.avg_rate))), with_team_value_rs: Math.round(sum(stock, s => n(s.with_team) * n(s.avg_rate))),
    team_members_active: members.filter(m => (m.status || 'Active') === 'Active').length, open_issue_lines: items.filter(i => n(i.pending) > 0).length,
    purchases_total: purch.length, used_last_90_days_pcs: sum(cons, 'qty'), red_low_stock: active.filter(s => s.stock_pct !== null && s.stock_pct < 25).length,
    settings: { non_moving_days: S0.non_moving_days, issue_open_days: S0.issue_open_days } };
  return { alerts: shown, hidden: A.length - shown.length, settings: S0, stats };
}
async function advisorDaily(res, force = false) {
  const day = today();
  if (!force) { const r = await q(sb.from('advisor_daily').select('*').eq('day', day)); if (r.length) return r[0]; }
  const past = await q(sb.from('advisor_daily').select('tips').lt('day', day).order('day', { ascending: false }).limit(10));
  const { data } = await sb.auth.getSession();
  const r = await fetch('/api/advisor', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (data.session?.access_token || '') },
    body: JSON.stringify({ alerts: res.alerts.slice(0, 25).map(a => ({ key: a.key, cat: a.cat, title: a.title, detail: a.detail })), stats: res.stats, tips_per_day: ADVISOR_TIPS_ON ? res.settings.tips_per_day : 0,
      past_tips: past.flatMap(p => (p.tips || []).map(t => t.title)) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'AI error ' + r.status);
  const row = { day, summary: j.summary || '', advice: j.advice || {}, tips: j.tips || [] };
  await q(sb.from('advisor_daily').upsert(row));
  return row;
}
const ADVISOR_TIPS_ON = false; // daily tips switched off for now – turn on again when the software goes live in the company
const SEV_LABEL = { red: '🔴 તાત્કાલિક', orange: '🟠 ધ્યાન આપો', blue: '🔵 વિચારો', grey: '⚪ ડેટા સુધારો' };
PAGES.advisor = async (el) => {
  el.innerHTML = '<div class="panel empty">ડેટા તપાસું છું…</div>';
  const res = await advisorCompute();
  const S0 = res.settings, cats = [...new Set(res.alerts.map(a => a.cat))];
  el.innerHTML = `
  <div class="panel adv-ai" id="advAI"><div class="panel-head"><h3>🤖 આજની AI સલાહ – ${dmy(today())}</h3><button class="btn small" id="advRegen" title="ફરીથી બનાવો">↻ નવી બનાવો</button></div><div id="advAIBody"><p class="muted">AI સલાહ તૈયાર થાય છે…</p></div></div>
  <div class="stats adv-stats">${['red', 'orange', 'blue', 'grey'].map(s => `<div class="stat adv-${s}"><div class="k">${SEV_LABEL[s]}</div><div class="v">${res.alerts.filter(a => a.sev === s).length}</div></div>`).join('')}</div>
  <div class="panel"><div class="panel-head"><h3>⚠️ ડેટા પરથી મળેલી ચેતવણીઓ (${res.alerts.length})</h3>
    <select id="advCat" style="max-width:220px"><option value="">બધી (${res.alerts.length})</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></div>
    ${res.hidden ? `<p class="sub">${res.hidden} ચેતવણી "થઈ ગયું / અવગણો" કરેલી હોવાથી છુપાવેલી છે.</p>` : ''}
    <div id="advList"></div></div>
  ${ADVISOR_TIPS_ON ? '<div class="panel"><div class="panel-head"><h3>💡 આજની ટિપ્સ</h3></div><div id="advTips"><p class="muted">તૈયાર થાય છે…</p></div></div>' : ''}
  <details class="panel adv-set"><summary><b>⚙️ સેટિંગ</b> <span class="muted">– ક્યારે ચેતવણી આપવી</span></summary>
    <form id="advSet" class="form-grid" style="margin-top:12px">
      <label>નોન-મૂવિંગ ગણવા (દિવસ)<input type="number" name="non_moving_days" min="7" max="365" value="${S0.non_moving_days}"></label>
      <label>Issue ખુલ્લો રહે તો ચેતવણી (દિવસ)<input type="number" name="issue_open_days" min="3" max="180" value="${S0.issue_open_days}"></label>
      <label>કારીગર નિષ્ક્રિય ગણવા (દિવસ)<input type="number" name="idle_member_days" min="7" max="365" value="${S0.idle_member_days}"></label>
      <label>આટલા દિવસમાં ખૂટે તો ચેતવણી<input type="number" name="runout_days" min="3" max="90" value="${S0.runout_days}"></label>
      ${ADVISOR_TIPS_ON ? `<label>રોજની ટિપ્સ (3–10)<input type="number" name="tips_per_day" min="3" max="10" value="${S0.tips_per_day}"></label>` : ''}
      <label>&nbsp;<button class="btn primary" type="submit">Save સેટિંગ</button></label>
    </form></details>`;
  let daily = null;
  const drawList = () => {
    const c = $('#advCat').value, list = res.alerts.filter(a => !c || a.cat === c);
    $('#advList').innerHTML = list.length ? list.map(a => `<div class="adv-item adv-${a.sev}">
      <div class="adv-top"><span class="adv-cat">${esc(a.cat)}</span><b>${esc(a.title)}</b></div>
      <div class="adv-detail">${esc(a.detail)}</div>
      ${daily?.advice?.[a.key] ? `<div class="adv-tip">🤖 ${esc(daily.advice[a.key])}</div>` : ''}
      <div class="adv-actions"><a class="btn small" href="${a.link}">ખોલો ›</a><button class="btn small" data-dis="${esc(a.key)}" data-st="done">✔ થઈ ગયું</button><button class="btn small" data-dis="${esc(a.key)}" data-st="ignore">અવગણો (30 દિવસ)</button></div></div>`).join('')
      : '<div class="empty">👍 અત્યારે કોઈ ચેતવણી નથી</div>';
    $$('[data-dis]', el).forEach(b => b.onclick = () => busy(b, async () => {
      const until = new Date(Date.now() + (b.dataset.st === 'done' ? 7 : 30) * 864e5).toISOString().slice(0, 10);
      await q(sb.from('advisor_dismissed').upsert({ key: b.dataset.dis, status: b.dataset.st, until_date: until }));
      res.alerts = res.alerts.filter(a => a.key !== b.dataset.dis); res.hidden++; drawList(); toast('સેવ થયું', 'ok');
    }));
  };
  const drawAI = () => {
    $('#advAIBody').innerHTML = daily?.summary ? `<p class="adv-summary">${esc(daily.summary)}</p>` : '<p class="muted">—</p>';
    if ($('#advTips')) $('#advTips').innerHTML = daily?.tips?.length ? `<ol class="adv-tips">${daily.tips.map(t => `<li><b>${esc(t.title)}</b><br>${esc(t.text)}</li>`).join('')}</ol>` : '<p class="muted">—</p>';
    drawList();
  };
  const loadAI = async force => {
    $('#advAIBody').innerHTML = '<p class="muted">AI સલાહ તૈયાર થાય છે… (10–20 સેકન્ડ)</p>';
    try { daily = await advisorDaily(res, force); drawAI(); }
    catch (e) { $('#advAIBody').innerHTML = `<p class="ai-card-e">⚠️ AI સલાહ ન બની: ${esc(errMsg(e))}</p>`; if ($('#advTips')) $('#advTips').innerHTML = '<p class="muted">—</p>'; }
  };
  $('#advCat').onchange = drawList; drawList();
  $('#advRegen').onclick = () => busy($('#advRegen'), () => loadAI(true));
  $('#advSet').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(e.target), rec = {}; Object.entries(d).forEach(([k, v]) => rec[k] = Math.trunc(n(v)));
    rec.updated_at = new Date().toISOString();
    await q(sb.from('advisor_settings').update(rec).eq('id', 1)); toast('સેટિંગ સેવ થયું', 'ok'); route();
  }); };
  loadAI(false);
};

/* =====================================================================
   MATERIAL USED LEDGER  (used = issued − returned, recorded when a Return closes the issue)
   ===================================================================== */
PAGES.usage = async (el) => {
  await loadMasters();
  const yS = today().slice(0, 4) + '-01-01';
  el.innerHTML = `
  <div class="panel"><h3>📒 Material Used Ledger – વપરાયેલું મટીરીયલ</h3>
    <p class="sub">ટીમને આપેલા મટીરીયલમાંથી જે પાછું ન આવ્યું તે પ્રોડક્ટમાં વપરાયું ગણાય છે (Return વખતે Issue પૂરો થાય ત્યારે). રૂપિયા = વપરાયેલા પીસ × સરેરાશ ખરીદ ભાવ.</p>
    <div class="filters">
      <label>Period<select id="uPer"><option value="m">આ મહિનો</option><option value="y">આ વર્ષ</option><option value="c">તારીખ પસંદ કરો</option></select></label>
      <label>From Date<input type="date" id="uFrom" value="${monthStart()}"></label>
      <label>To Date<input type="date" id="uTo" value="${today()}"></label>
      <label>Material<select id="uMat" class="lm">${materialOptions('', { activeOnly: false, placeholder: 'All materials' })}</select></label>
      <label>&nbsp;<button class="btn primary" id="uGo">Show</button></label>
    </div></div>
  <div class="summary-cards stats" id="uCards"></div>
  <div class="panel"><div class="panel-head"><h3>Material-wise (નામ પ્રમાણે) વપરાશ</h3>${exportButtons('us')}</div><div id="uSum"></div></div>
  <div class="panel"><div class="panel-head"><h3>Ledger – તારીખ પ્રમાણે વિગત</h3>${exportButtons('ul')}</div><div id="uLed"></div></div>`;
  const per = $('#uPer'), from = $('#uFrom'), to = $('#uTo');
  per.onchange = () => { if (per.value === 'm') from.value = monthStart(); if (per.value === 'y') from.value = yS; if (per.value !== 'c') { to.value = today(); run(); } };
  [from, to].forEach(i => i.addEventListener('change', () => per.value = 'c'));
  let summary = [], ledger = [], subtitle = '';
  const run = () => busy($('#uGo'), async () => {
    const f = from.value, t = to.value, mat = $('#uMat').value;
    const cons = await fetchAll('v_consumptions', b => { if (f) b = b.gte('cons_date', f); if (t) b = b.lte('cons_date', t); if (mat) b = b.eq('material_id', mat); return b.order('cons_date').order('created_at'); });
    const ids = [...new Set(cons.map(c => c.issue_item_id))], ret = {};
    for (let i = 0; i < ids.length; i += 200) {
      const rr = await q(sb.from('returns').select('issue_item_id,qty').in('issue_item_id', ids.slice(i, i + 200)));
      rr.forEach(r => ret[r.issue_item_id] = (ret[r.issue_item_id] || 0) + n(r.qty));
    }
    const lineSeen = new Set();
    const rows = cons.map(c => {
      const first = !lineSeen.has(c.issue_item_id); lineSeen.add(c.issue_item_id);
      const issued = first ? n(c.line_issued) : 0, returned = first ? (ret[c.issue_item_id] || 0) : 0;
      return { ...c, issued, returned, pct: n(c.line_issued) ? Math.round(n(c.qty) / n(c.line_issued) * 100) : 0 };
    });
    // summary by material name + size
    const sm = {};
    rows.forEach(r => { const k = r.material_id; const x = sm[k] ||= { material_name: r.material_name, size_mm: r.size_mm, avg_rate: r.avg_rate, issued: 0, returned: 0, used: 0, cost: 0 }; x.issued += r.issued; x.returned += r.returned; x.used += n(r.qty); x.cost += n(r.cost); });
    summary = Object.values(sm).map(x => ({ ...x, pct: x.issued ? Math.round(x.used / x.issued * 100) : 0 })).sort((a, b) => b.cost - a.cost);
    // ledger grouped by material with running totals
    ledger = [];
    const byMat = {};
    rows.forEach(r => (byMat[r.material_id] ||= []).push(r));
    Object.values(byMat).sort((a, b) => a[0].material_name.localeCompare(b[0].material_name) || cmpSize(a[0].size_mm, b[0].size_mm)).forEach(list => {
      ledger.push({ __group: `${esc(list[0].material_name)} – ${size(list[0].size_mm)}` });
      let rq = 0, rc = 0;
      list.forEach(r => { rq += n(r.qty); rc += n(r.cost); ledger.push({ ...r, run_qty: rq, run_cost: rc }); });
    });
    subtitle = `Period: ${dmy(f) || 'start'} to ${dmy(t) || 'today'}${mat ? ' · ' + matLabel(matById(mat)) : ''}`;
    const tq = sum(rows, 'qty'), tc = sum(rows, 'cost');
    $('#uCards').innerHTML = `
      <div class="stat value"><div class="k">વપરાયેલું મટીરીયલ (₹)</div><div class="v">${money(tc)}</div><div class="s">${esc(subtitle)}</div></div>
      <div class="stat"><div class="k">વપરાયેલા પીસ</div><div class="v">${fmt(tq)}</div><div class="s">${summary.length} material sizes</div></div>
      <div class="stat"><div class="k">ટીમને આપ્યા / પાછા આવ્યા</div><div class="v">${fmt(sum(rows, 'issued'))} / ${fmt(sum(rows, 'returned'))}</div><div class="s">આ ગાળામાં પૂરા થયેલા Issue</div></div>`;
    $('#uSum').innerHTML = table(sumCols, summary, { empty: 'આ ગાળામાં કોઈ મટીરીયલ વપરાયું નથી' });
    $('#uLed').innerHTML = table(ledCols, ledger, { empty: 'આ ગાળામાં કોઈ મટીરીયલ વપરાયું નથી' });
  });
  const sumCols = [{ k: 'material_name', l: 'Material Name' }, { k: 'size_mm', l: 'Size', f: 'size' },
    { k: 'issued', l: 'Issued (pcs)', f: 'num', total: 1 }, { k: 'returned', l: 'Returned (pcs)', f: 'num', total: 1 }, { k: 'used', l: 'Used (pcs)', f: 'num', total: 1 },
    { k: 'pct', l: 'Used %', f: v => v + '%', numeric: 1 }, { k: 'avg_rate', l: 'Avg Rate', f: 'money' }, { k: 'cost', l: 'Used Value (₹)', f: 'money', total: 1 }];
  const ledCols = [{ k: 'cons_date', l: 'Date', f: 'date' }, { k: 'issue_no', l: 'Issue No' }, { k: 'member_name', l: 'Team Member' }, { k: 'design_no', l: 'Design' },
    { k: 'issued', l: 'Issued', f: 'num', total: 1 }, { k: 'returned', l: 'Returned', f: 'num', total: 1 }, { k: 'qty', l: 'Used (pcs)', f: 'num', total: 1 },
    { k: 'pct', l: 'Used %', f: v => v + '%', numeric: 1 }, { k: 'avg_rate', l: 'Rate', f: 'money' }, { k: 'cost', l: 'Used ₹', f: 'money', total: 1 },
    { k: 'run_qty', l: 'Running pcs', f: 'num' }, { k: 'run_cost', l: 'Running ₹', f: 'money' }];
  bindExport(el, 'us', () => ({ title: 'Material Used Summary', cols: sumCols, rows: summary, subtitle }));
  bindExport(el, 'ul', () => ({ title: 'Material Used Ledger', cols: ledCols, rows: ledger, subtitle }));
  $('#uGo').onclick = run; $('#uMat').addEventListener('change', run);
  await run();
};

PAGES['design-report'] = async (el) => {
  await loadMasters();
  el.innerHTML = `
  <div class="panel"><h3>Design-wise Material Usage Report</h3><p class="sub">Which material was used in which design, how much, by whom and at what cost. "Issued" and "Returned" are from the issue lines that were used for that design.</p>
    <div class="filters">
      <label>From Date<input type="date" id="dFrom" value="${monthStart()}"></label>
      <label>To Date<input type="date" id="dTo" value="${today()}"></label>
      <label>Design Number<input id="dNo" list="designList" placeholder="All"></label>
      <label>Material<select id="dMat">${materialOptions('', { activeOnly: false, placeholder: 'All materials' })}</select></label>
      <label>Team Member<select id="dMem">${memberOptions('', { activeOnly: false, placeholder: 'All members' })}</select></label>
      <label>Branch<select id="dBr"><option value="">All branches</option>${branchList().map(b => `<option>${esc(b)}</option>`).join('')}</select></label>
      <label>&nbsp;<button class="btn primary" id="dGo">Search</button></label>
    </div>${designDatalist()}</div>
  <div class="panel"><div class="panel-head"><h3>Design Summary</h3>${exportButtons('ds')}</div><div id="dSum"></div></div>
  <div class="panel"><div class="panel-head"><h3>Design-wise Detail</h3>${exportButtons('dd')}</div><div id="dBody"></div></div>`;
  let rows = [], summary = [], subtitle = '';
  const run = () => busy($('#dGo'), async () => {
    const from = $('#dFrom').value, to = $('#dTo').value, dn = $('#dNo').value.trim().toUpperCase(), mat = $('#dMat').value, mem = $('#dMem').value, br = $('#dBr').value;
    const cons = await fetchAll('v_consumptions', b => {
      if (from) b = b.gte('cons_date', from); if (to) b = b.lte('cons_date', to);
      if (dn) b = b.ilike('design_no', `%${dn}%`); if (mat) b = b.eq('material_id', mat); if (mem) b = b.eq('member_id', mem); if (br) b = b.eq('branch', br);
      return b;
    });
    const itemIds = [...new Set(cons.map(c => c.issue_item_id))];
    const retByItem = {};
    for (let i = 0; i < itemIds.length; i += 200) {
      const rr = await q(sb.from('returns').select('issue_item_id,qty').in('issue_item_id', itemIds.slice(i, i + 200)));
      rr.forEach(r => retByItem[r.issue_item_id] = (retByItem[r.issue_item_id] || 0) + n(r.qty));
    }
    const flat = designAggregate(cons, retByItem);
    rows = []; let last = null;
    flat.forEach(r => { if (r.design_no !== last) { rows.push({ __group: `Design ${esc(r.design_no)} ${r.design_name ? '– ' + esc(r.design_name) : ''}` }); last = r.design_no; } rows.push(r); });
    const sm = {};
    cons.forEach(c => { const s = sm[c.design_no] ||= { design_no: c.design_no, design_name: c.design_name, materials: new Set(), members: new Set(), used: 0, cost: 0 }; s.used += n(c.qty); s.cost += n(c.cost); s.materials.add(c.material_id); s.members.add(c.member_id); if (!s.design_name) s.design_name = c.design_name; });
    summary = Object.values(sm).map(s => ({ ...s, materials: s.materials.size, members: s.members.size })).sort((a, b) => b.used - a.used);
    subtitle = `Period: ${dmy(from) || 'start'} to ${dmy(to) || 'today'}${dn ? ' · Design: ' + dn : ''}${mat ? ' · ' + matLabel(matById(mat)) : ''}${mem ? ' · ' + memById(mem).name : ''}${br ? ' · ' + br : ''}`;
    $('#dSum').innerHTML = table(sumCols, summary, { empty: 'No consumption in this period' });
    $('#dBody').innerHTML = table(designCols, rows, { empty: 'No consumption in this period' });
  });
  const sumCols = [{ k: 'design_no', l: 'Design Number' }, { k: 'design_name', l: 'Design Name' }, { k: 'materials', l: 'Material Sizes Used', f: 'num' }, { k: 'members', l: 'Team Members', f: 'num' },
    { k: 'used', l: 'Total Pieces Used', f: 'num', total: 1 }, { k: 'cost', l: 'Total Material Cost', f: 'money', total: 1 }];
  bindExport(el, 'ds', () => ({ title: 'Design Summary', cols: sumCols, rows: summary, subtitle }));
  bindExport(el, 'dd', () => ({ title: 'Design-wise Material Usage Report', cols: designCols, rows, subtitle }));
  $('#dGo').onclick = run; await run();
};

/* =====================================================================
   MATERIAL TRANSACTION HISTORY
   ===================================================================== */
PAGES.history = async (el, arg) => {
  await loadMasters();
  el.innerHTML = `<div class="panel"><div class="filters"><label>Material & Size<select id="hMat">${materialOptions(arg || '', { activeOnly: false, placeholder: 'Select material to open its history' })}</select></label></div></div><div id="hBody"></div>`;
  $('#hMat').onchange = () => location.hash = '#/history/' + $('#hMat').value;
  if (!arg) { $('#hBody').innerHTML = '<div class="panel empty">Select a material to see its complete record – purchase to final consumption.</div>'; return; }
  const id = Number(arg);
  const [stockArr, ledger, lines, cons] = await Promise.all([
    q(sb.from('v_material_stock').select('*').eq('id', id)),
    fetchAll('v_stock_ledger', b => b.eq('material_id', id).order('txn_date').order('created_at')),
    fetchAll('v_issue_items', b => b.eq('material_id', id).order('issue_date')),
    fetchAll('v_consumptions', b => b.eq('material_id', id)),
  ]);
  const s = stockArr[0]; if (!s) { $('#hBody').innerHTML = '<div class="panel">Material not found</div>'; return; }
  const purchases = ledger.filter(l => l.txn_type === 'PURCHASE');
  const byDesign = {}; cons.forEach(c => { const d = byDesign[c.design_no] ||= { design_no: c.design_no, design_name: c.design_name, qty: 0, cost: 0 }; d.qty += n(c.qty); d.cost += n(c.cost); });
  const byMem = {}; lines.forEach(l => { const m = byMem[l.member_id] ||= { member_name: l.member_name, emp_code: l.emp_code, branch: l.branch, first: l.issue_date, last: l.issue_date, issued: 0, used: 0, returned: 0, pending: 0 }; m.issued += l.issued; m.used += l.used; m.returned += l.returned; m.pending += l.pending; m.last = l.issue_date; });
  const c = colorOf(s.stock_pct);
  const lastP = purchases[purchases.length - 1];
  const ledCols = [{ k: 'txn_date', l: 'Date', f: 'date' }, { k: 'txn_no', l: 'Transaction ID' }, { k: 'txn_type', l: 'Type', f: v => `<span class="pill t-${v.split(' ')[0]}">${v}</span>`, x: v => v },
    { k: 'party', l: 'Party / Purpose' }, { k: 'member', l: 'Team Member' }, { k: 'design_no', l: 'Design' }, { k: 'ref', l: 'Ref' },
    { k: 'qty_in', l: 'In', f: 'num', total: 1 }, { k: 'qty_out', l: 'Out', f: 'num', total: 1 }, { k: 'qty_used', l: 'Used (team)', f: 'num', total: 1 },
    { k: 'balance', l: 'Company Balance', f: v => `<b>${fmt(v)}</b>`, numeric: 1 }, { k: 'created_by', l: 'User' }];
  const ledRows = [{ txn_date: '', txn_no: '—', txn_type: 'OPENING', party: 'Opening Stock', qty_in: 0, qty_out: 0, qty_used: 0, balance: s.opening_stock }, ...ledger];
  const memRows = Object.values(byMem), desRows = Object.values(byDesign).sort((a, b) => b.qty - a.qty);
  $('#hBody').innerHTML = `
    <div class="summary-cards">
      <div class="stat"><div class="k">Material</div><div class="v" style="font-size:16px">${esc(matLabel(s))}</div><div class="s"><span class="pill dot c-${c}">${s.stock_pct === null ? 'No max capacity' : s.stock_pct + '% · ' + colorName[c]}</span></div></div>
      <div class="stat"><div class="k">Opening</div><div class="v">${fmt(s.opening_stock)}</div></div>
      <div class="stat"><div class="k">Purchased</div><div class="v">${fmt(s.purchased)}</div></div>
      <div class="stat"><div class="k">Issued to team</div><div class="v">${fmt(s.issued)}</div></div>
      <div class="stat"><div class="k">Used in designs</div><div class="v">${fmt(s.consumed)}</div></div>
      <div class="stat"><div class="k">Returned</div><div class="v">${fmt(s.returned)}</div></div>
      <div class="stat"><div class="k">With team now</div><div class="v">${fmt(s.with_team)}</div></div>
      <div class="stat"><div class="k">Available in company</div><div class="v">${fmt(s.available)}</div><div class="s">Max ${s.max_capacity ? fmt(s.max_capacity) : '—'}</div></div>
    </div>
    <div class="panel"><h3>Quick answers</h3><ul class="qa">
      <li><span>1. Last purchased on</span><b>${lastP ? dmy(lastP.txn_date) : '—'}</b></li>
      <li><span>2. Purchased from</span><b>${esc([...new Set(purchases.map(p => p.party).filter(Boolean))].join(', ') || '—')}</b></li>
      <li><span>3. Pieces purchased</span><b>${fmt(s.purchased)}</b></li>
      <li><span>4. Given to team members</span><b>${esc(memRows.map(m => m.member_name).join(', ') || '—')}</b></li>
      <li><span>5. Issue dates</span><b>${lines.length ? dmy(lines[0].issue_date) + ' → ' + dmy(lines[lines.length - 1].issue_date) : '—'}</b></li>
      <li><span>6. Used in designs</span><b>${esc(desRows.map(d => d.design_no).join(', ') || '—')}</b></li>
      <li><span>7. Pieces used</span><b>${fmt(s.consumed)}</b></li>
      <li><span>8. Pieces returned</span><b>${fmt(s.returned)}</b></li>
      <li><span>9. Pending with team members</span><b>${fmt(s.with_team)}</b></li>
      <li><span>10. Available in company now</span><b>${fmt(s.available)}</b></li>
    </ul></div>
    <div class="grid g2">
      <div class="panel"><h3>Team Members</h3>${table([{ k: 'member_name', l: 'Member' }, { k: 'issued', l: 'Issued', f: 'num', total: 1 }, { k: 'used', l: 'Used', f: 'num', total: 1 }, { k: 'returned', l: 'Returned', f: 'num', total: 1 }, { k: 'pending', l: 'Pending', f: 'num', total: 1 }], memRows, { empty: 'Not issued yet' })}</div>
      <div class="panel"><h3>Designs</h3>${table([{ k: 'design_no', l: 'Design' }, { k: 'design_name', l: 'Name' }, { k: 'qty', l: 'Pieces Used', f: 'num', total: 1 }, { k: 'cost', l: 'Cost', f: 'money', total: 1 }], desRows, { empty: 'Not used in any design yet' })}</div>
    </div>
    <div class="panel"><div class="panel-head"><h3>Complete Transaction History (Stock Ledger)</h3>${exportButtons('led')}</div>${table(ledCols, ledRows)}</div>`;
  bindExport(el, 'led', () => ({ title: 'Material-wise Stock Ledger', cols: ledCols, rows: ledRows, subtitle: matLabel(s) }));
};

/* =====================================================================
   REPORTS & EXPORT
   ===================================================================== */
const REPORTS = {
  employee: { t: 'Employee-wise Material Report', date: 'issue' },
  design: { t: 'Design-wise Material Usage Report', date: 'cons' },
  issue: { t: 'Material Issue Report', date: 'issue' },
  return: { t: 'Material Return Report', date: 'ret' },
  pending: { t: 'Pending Material Report', date: 'none' },
  branch: { t: 'Branch-wise Material Report', date: 'issue' },
  daily: { t: 'Daily Consumption Report', date: 'cons' },
  monthly: { t: 'Monthly Consumption Report', date: 'cons' },
  ledger: { t: 'Material-wise Stock Ledger', date: 'ledger' },
};

PAGES.reports = async (el) => {
  await loadMasters();
  el.innerHTML = `
  <div class="panel"><h3>Reports</h3><p class="sub">Choose a report, set filters and download in Excel or PDF.</p>
    <div class="filters">
      <label>Report<select id="rType">${Object.entries(REPORTS).map(([k, r]) => `<option value="${k}">${r.t}</option>`).join('')}</select></label>
      <label>From Date<input type="date" id="rFrom" value="${monthStart()}"></label>
      <label>To Date<input type="date" id="rTo" value="${today()}"></label>
      <label>Team Member<select id="rMem">${memberOptions('', { activeOnly: false, placeholder: 'All members' })}</select></label>
      <label>Material<select id="rMat">${materialOptions('', { activeOnly: false, placeholder: 'All materials' })}</select></label>
      <label>Branch<select id="rBr"><option value="">All branches</option>${branchList().map(b => `<option>${esc(b)}</option>`).join('')}</select></label>
      <label>&nbsp;<button class="btn primary" id="rGo">Show Report</button></label>
    </div><p class="muted small" id="rNote"></p></div>
  <div class="panel"><div class="panel-head"><h3 id="rTitle">Report</h3>${exportButtons('rep')}</div><div id="rBody"></div></div>`;
  let cur = { title: '', cols: [], rows: [], subtitle: '' };
  const note = () => {
    const t = $('#rType').value;
    $('#rNote').textContent = t === 'pending' ? 'Pending report shows material pending with team members as of today (dates are ignored).'
      : t === 'ledger' ? 'Select one material. Balance is the running company stock.' : '';
  };
  $('#rType').onchange = note; note();
  const run = () => busy($('#rGo'), async () => {
    const type = $('#rType').value, from = $('#rFrom').value, to = $('#rTo').value, mem = $('#rMem').value, mat = $('#rMat').value, br = $('#rBr').value;
    const R = REPORTS[type];
    const dates = (b, col) => { if (from) b = b.gte(col, from); if (to) b = b.lte(col, to); return b; };
    const common = b => { if (mem) b = b.eq('member_id', mem); if (mat) b = b.eq('material_id', mat); if (br) b = b.eq('branch', br); return b; };
    let cols = [], rows = [];
    if (type === 'employee' || type === 'branch' || type === 'issue' || type === 'pending') {
      const items = await fetchAll('v_issue_items', b => { b = common(b); if (type !== 'pending') b = dates(b, 'issue_date'); else b = b.gt('pending', 0); return b.order('issue_date').order('issue_no'); });
      if (type === 'issue' || type === 'pending') {
        rows = items;
        cols = [{ k: 'issue_no', l: 'Issue No' }, { k: 'issue_date', l: 'Issue Date', f: 'date' }, { k: 'emp_code', l: 'Emp ID' }, { k: 'member_name', l: 'Team Member' }, { k: 'branch', l: 'Branch' },
          { k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'issued', l: 'Issued', f: 'num', total: 1 },
          ...(type === 'pending' ? [{ k: 'used', l: 'Used', f: 'num', total: 1 }, { k: 'returned', l: 'Returned', f: 'num', total: 1 }, { k: 'pending', l: 'Pending', f: 'num', total: 1 }] : [{ k: 'design_no', l: 'Design' }, { k: 'remarks', l: 'Remarks' }, { k: 'created_by', l: 'User' }])];
      } else {
        const keyF = type === 'employee' ? (i => [i.member_id, i.material_id]) : (i => [i.branch, i.material_id]);
        const g = {};
        items.forEach(i => { const k = keyF(i).join('|'); const r = g[k] ||= { emp_code: i.emp_code, member_name: i.member_name, branch: i.branch || '-', material_name: i.material_name, size_mm: i.size_mm, issued: 0, used: 0, returned: 0, pending: 0 }; r.issued += i.issued; r.used += i.used; r.returned += i.returned; r.pending += i.pending; });
        rows = Object.values(g).sort((a, b) => (type === 'employee' ? a.member_name.localeCompare(b.member_name) : a.branch.localeCompare(b.branch)) || a.material_name.localeCompare(b.material_name) || cmpSize(a.size_mm, b.size_mm));
        cols = [...(type === 'employee' ? [{ k: 'emp_code', l: 'Emp ID' }, { k: 'member_name', l: 'Team Member' }, { k: 'branch', l: 'Branch' }] : [{ k: 'branch', l: 'Branch / Unit' }]),
          { k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'issued', l: 'Issued', f: 'num', total: 1 }, { k: 'used', l: 'Used', f: 'num', total: 1 },
          { k: 'returned', l: 'Returned', f: 'num', total: 1 }, { k: 'pending', l: 'Pending', f: 'num', total: 1 }];
      }
    } else if (type === 'return') {
      rows = await fetchAll('v_returns', b => { b = dates(b, 'return_date'); if (br) b = b.eq('branch', br); return b.order('return_date'); });
      if (mem) { const m = memById(mem); rows = rows.filter(r => r.emp_code === m.emp_code); }
      if (mat) { const m = matById(mat); rows = rows.filter(r => r.material_name === m.name && normSize(r.size_mm) === normSize(m.size_mm)); }
      cols = [{ k: 'txn_no', l: 'Txn ID' }, { k: 'return_date', l: 'Return Date', f: 'date' }, { k: 'emp_code', l: 'Emp ID' }, { k: 'member_name', l: 'Team Member' }, { k: 'issue_no', l: 'Issue No' },
        { k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'qty', l: 'Return Qty', f: 'num', total: 1 }, { k: 'branch', l: 'Branch' }, { k: 'remarks', l: 'Remarks' }, { k: 'created_by', l: 'User' }];
    } else if (type === 'design' || type === 'daily' || type === 'monthly') {
      const cons = await fetchAll('v_consumptions', b => common(dates(b, 'cons_date')).order('cons_date'));
      if (type === 'design') {
        const itemIds = [...new Set(cons.map(c => c.issue_item_id))], ret = {};
        for (let i = 0; i < itemIds.length; i += 200) (await q(sb.from('returns').select('issue_item_id,qty').in('issue_item_id', itemIds.slice(i, i + 200)))).forEach(r => ret[r.issue_item_id] = (ret[r.issue_item_id] || 0) + n(r.qty));
        rows = designAggregate(cons, ret); cols = designCols;
      } else {
        const keyOf = c => type === 'daily' ? c.cons_date : c.cons_date.slice(0, 7);
        const g = {};
        cons.forEach(c => { const k = keyOf(c) + '|' + c.material_id; const r = g[k] ||= { period: keyOf(c), material_name: c.material_name, size_mm: c.size_mm, qty: 0, cost: 0, designs: new Set() }; r.qty += n(c.qty); r.cost += n(c.cost); r.designs.add(c.design_no); });
        rows = Object.values(g).map(r => ({ ...r, designs: [...r.designs].join(', ') })).sort((a, b) => a.period.localeCompare(b.period) || a.material_name.localeCompare(b.material_name));
        cols = [{ k: 'period', l: type === 'daily' ? 'Date' : 'Month', f: v => type === 'daily' ? dmy(v) : v.split('-').reverse().join('-'), x: v => type === 'daily' ? dmy(v) : v.split('-').reverse().join('-') },
          { k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'qty', l: 'Pieces Consumed', f: 'num', total: 1 }, { k: 'cost', l: 'Material Cost', f: 'money', total: 1 }, { k: 'designs', l: 'Designs' }];
      }
    } else if (type === 'ledger') {
      if (!mat) throw new Error('Select a material for the stock ledger');
      rows = await fetchAll('v_stock_ledger', b => dates(b.eq('material_id', mat), 'txn_date').order('txn_date').order('created_at'));
      cols = [{ k: 'txn_date', l: 'Date', f: 'date' }, { k: 'txn_no', l: 'Transaction ID' }, { k: 'txn_type', l: 'Type' }, { k: 'party', l: 'Party / Purpose' }, { k: 'member', l: 'Team Member' },
        { k: 'design_no', l: 'Design' }, { k: 'qty_in', l: 'In', f: 'num', total: 1 }, { k: 'qty_out', l: 'Out', f: 'num', total: 1 }, { k: 'qty_used', l: 'Used (team)', f: 'num', total: 1 },
        { k: 'balance', l: 'Balance', f: 'num' }, { k: 'created_by', l: 'User' }];
    }
    const sub = [R.date !== 'none' ? `Period: ${dmy(from) || 'start'} to ${dmy(to) || 'today'}` : 'As on ' + dmy(today()),
      mem && 'Member: ' + memById(mem).name, mat && 'Material: ' + matLabel(matById(mat)), br && 'Branch: ' + br].filter(Boolean).join(' · ');
    cur = { title: R.t, cols, rows, subtitle: sub };
    $('#rTitle').textContent = `${R.t} (${rows.length})`;
    $('#rBody').innerHTML = `<p class="muted small">${esc(sub)}</p>` + table(cols, rows);
  });
  $('#rGo').onclick = run;
  bindExport(el, 'rep', () => cur);
  await run();
};

/* =====================================================================
   USERS (admin)
   ===================================================================== */
PAGES.users = async (el) => {
  if (!S.isAdmin) { el.innerHTML = '<div class="panel">Only admin can manage users.</div>'; return; }
  const users = await fetchAll('app_users', b => b.order('created_at'));
  el.innerHTML = `
  <div class="panel"><h3>Allow a user</h3><p class="sub">Add the 10-digit mobile number (or email) of the person. They then create an account with this number on the sign-in page. Every transaction saves the user's name.</p>
    <form id="uForm"><div class="form-grid">
      <label>Mobile Number or Email *<input name="email" type="text" required placeholder="9876543210 અથવા name@gmail.com"></label>
      <label>Full Name *<input name="full_name" required></label>
      <label>Role<select name="role"><option value="staff">Staff (entries & reports)</option><option value="admin">Admin (also delete & users)</option></select></label>
    </div><div class="form-actions"><button class="btn primary">Save User</button></div></form></div>
  <div class="panel"><h3>Users</h3>${table([{ k: 'email', l: 'Mobile / Email', f: v => esc(showLogin(v)) }, { k: 'full_name', l: 'Name' }, { k: 'role', l: 'Role' },
    { k: 'active', l: 'Status', f: v => v ? '<span class="pill on">Active</span>' : '<span class="pill off">Blocked</span>' },
    { k: 'email', l: '', f: (v, r) => v === S.me.email ? '<span class="muted small">you</span>' : `<div class="row-actions"><button class="btn small" data-role="${esc(v)}">${r.role === 'admin' ? 'Make Staff' : 'Make Admin'}</button><button class="btn small" data-act="${esc(v)}">${r.active ? 'Block' : 'Unblock'}</button></div>` }], users, { foot: false })}</div>`;
  $('#uForm').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(e.target);
    const id = loginEmail(d.email);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(id)) throw new Error('10 અંકનો મોબાઇલ નંબર અથવા સાચો email લખો');
    await q(sb.from('app_users').upsert({ email: id, full_name: d.full_name, role: d.role, active: true }));
    toast('User saved', 'ok'); route();
  }); };
  $$('[data-role]', el).forEach(b => b.onclick = () => busy(b, async () => {
    const u = users.find(x => x.email === b.dataset.role);
    await q(sb.from('app_users').update({ role: u.role === 'admin' ? 'staff' : 'admin' }).eq('email', u.email)); route();
  }));
  $$('[data-act]', el).forEach(b => b.onclick = () => busy(b, async () => {
    const u = users.find(x => x.email === b.dataset.act);
    await q(sb.from('app_users').update({ active: !u.active }).eq('email', u.email)); route();
  }));
};


/* =====================================================================
   AI ASSISTANT (bottom-right). Server function /api/chat keeps the OpenAI key secret.
   ===================================================================== */
const AI = { msgs: [], busy: false, chatId: null, loaded: false, view: 'chat' };
/* ---- saved chats (Supabase: ai_chats / ai_messages, each login sees only its own) ---- */
const cleanActions = acts => acts ? acts.map(({ saving, ...a }) => a) : null;
let aiQueue = Promise.resolve();
function aiPersist(m) { aiQueue = aiQueue.then(() => aiPersistNow(m)); return aiQueue; }
async function aiPersistNow(m) {
  try {
    if (!AI.chatId) {
      const first = AI.msgs.find(x => x.role === 'user')?.content || 'નવી ચેટ';
      const c = await q(sb.from('ai_chats').insert({ title: first.slice(0, 60) }).select('id').single());
      AI.chatId = c.id;
    }
    const r = await q(sb.from('ai_messages').insert({ chat_id: AI.chatId, role: m.role, content: m.content, actions: cleanActions(m.actions) }).select('id').single());
    m.id = r.id;
    await q(sb.from('ai_chats').update({ updated_at: new Date().toISOString() }).eq('id', AI.chatId));
  } catch (e) { console.warn('chat save failed', e); }
}
function aiPersistActions(m) { aiQueue = aiQueue.then(() => aiPersistActionsNow(m)); return aiQueue; }
async function aiPersistActionsNow(m) {
  if (!m?.id) return;
  try { await q(sb.from('ai_messages').update({ actions: cleanActions(m.actions) }).eq('id', m.id)); } catch (e) { console.warn(e); }
}
async function aiLoadChat(id) {
  const rows = await fetchAll('ai_messages', b => b.eq('chat_id', id).order('id'));
  AI.chatId = id; AI.msgs = rows.map(r => ({ id: r.id, role: r.role, content: r.content, actions: r.actions || undefined }));
  AI.view = 'chat'; aiRender();
}
async function aiLoadLatest() {
  if (AI.loaded) return; AI.loaded = true;
  try {
    const c = await q(sb.from('ai_chats').select('id').order('updated_at', { ascending: false }).limit(1));
    if (c.length && !AI.msgs.length) await aiLoadChat(c[0].id);
  } catch (e) { console.warn(e); }
}
function aiNewChat() { if (AI.busy) return; AI.chatId = null; AI.msgs = []; AI.view = 'chat'; aiRender(); $('#aiInput').focus(); }
async function aiShowHistory() {
  if (AI.busy) return;
  AI.view = 'hist'; const box = $('#aiMsgs');
  box.innerHTML = '<div class="ai-msg bot"><p>લોડ થાય છે…</p></div>';
  let list = [];
  try { list = await q(sb.from('ai_chats').select('id,title,updated_at').order('updated_at', { ascending: false }).limit(200)); } catch (e) { box.innerHTML = `<div class="ai-card-e">⚠️ ${esc(errMsg(e))}</div>`; return; }
  box.innerHTML = `<div class="ai-hist-h"><b>🕘 જૂની ચેટ (${list.length})</b><button type="button" class="btn small" id="aiBack">← પાછા</button></div>`
    + (list.length ? list.map(c => `<div class="ai-hist ${c.id === AI.chatId ? 'cur' : ''}" data-chat="${c.id}"><div><div class="t">${esc(c.title)}</div><div class="d">${esc(new Date(c.updated_at).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }))}</div></div><button type="button" class="ai-del" data-delchat="${c.id}" title="ડિલીટ">🗑</button></div>`).join('')
      : '<div class="empty">હજી કોઈ ચેટ સેવ નથી</div>');
  $('#aiBack').onclick = () => { AI.view = 'chat'; aiRender(); };
  $$('[data-chat]', box).forEach(d => d.onclick = e => { if (!e.target.closest('[data-delchat]')) aiLoadChat(Number(d.dataset.chat)); });
  $$('[data-delchat]', box).forEach(b => b.onclick = async () => {
    if (!confirm('આ ચેટ ડિલીટ કરવી છે? (એન્ટ્રીઓ ડિલીટ નહીં થાય, ફક્ત વાતચીત)')) return;
    try { await q(sb.from('ai_chats').delete().eq('id', b.dataset.delchat)); if (Number(b.dataset.delchat) === AI.chatId) { AI.chatId = null; AI.msgs = []; } toast('ચેટ ડિલીટ થઈ', 'ok'); aiShowHistory(); }
    catch (e) { toast(errMsg(e), 'err'); }
  });
}
const AI_SUGGEST = ['આજે કયો સ્ટોક ઓછો (RED) છે?', 'કંપનીમાં કેટલા રૂપિયાનો સ્ટોક છે?', 'કોની પાસે કેટલો માલ બાકી છે?', 'J001 ડિઝાઇનમાં કયું મટિરિયલ વપરાયું?'];
function mdLite(t) {
  const lines = esc(t).split('\n'); let html = '', inList = false, table = [];
  const flushTable = () => {
    if (!table.length) return;
    const rows = table.filter(r => !/^\|?\s*:?-{2,}/.test(r)).map(r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
    html += `<div class="table-wrap"><table>${rows.map((r, i) => `<tr>${r.map(c => i ? `<td>${c}</td>` : `<th>${c}</th>`).join('')}</tr>`).join('')}</table></div>`;
    table = [];
  };
  for (const raw of lines) {
    const l = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    if (/^\s*\|.*\|\s*$/.test(raw)) { if (inList) { html += '</ul>'; inList = false; } table.push(l.trim()); continue; }
    flushTable();
    const m = l.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
    if (m) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${m[1]}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    html += l.trim() ? `<p>${l.replace(/^#+\s*/, '')}</p>` : '';
  }
  flushTable(); if (inList) html += '</ul>';
  return html;
}
function aiRender() {
  const box = $('#aiMsgs');
  box.innerHTML = (AI.msgs.length ? '' : `<div class="ai-msg bot"><p>નમસ્તે ${esc(S.me?.full_name || '')} 🙏<br>હું તમારા સ્ટોક, ટીમ, ડિઝાઇન અને રિપોર્ટ વિશે જવાબ આપી શકું છું, અને નવું મટીરીયલ, એડિટ, સ્ટોક-ઇન, Issue અને Return ની એન્ટ્રી તૈયાર કરી શકું છું. દરેક એન્ટ્રી તમે "હા, સેવ કરો" દબાવો પછી જ સેવ થશે.</p></div>
      <div class="ai-chips">${AI_SUGGEST.map(q => `<button type="button" class="ai-chip">${esc(q)}</button>`).join('')}</div>`)
    + AI.msgs.map((m, mi) => `<div class="ai-msg ${m.role === 'user' ? 'me' : 'bot'}">${m.role === 'user' ? `<p>${esc(m.content)}</p>` : mdLite(m.content)}</div>`
      + (m.actions || []).map((a, ai) => aiCard(a, mi, ai)).join('')).join('')
    + (AI.busy ? '<div class="ai-msg bot"><p class="ai-typing"><span></span><span></span><span></span></p></div>' : '');
  $$('.ai-chip', box).forEach(b => b.onclick = () => aiAsk(b.textContent));
  $$('[data-aisave]', box).forEach(b => b.onclick = () => aiSave(b, ...b.dataset.aisave.split(',').map(Number)));
  $$('[data-aicancel]', box).forEach(b => b.onclick = () => { const [mi, ai] = b.dataset.aicancel.split(',').map(Number); AI.msgs[mi].actions[ai].state = 'cancel'; aiPersistActions(AI.msgs[mi]); aiRender(); });
  box.scrollTop = box.scrollHeight;
}
function aiCard(a, mi, ai) {
  const st = a.state || 'new';
  return `<div class="ai-card ${st}"><div class="ai-card-h">📝 ${esc(a.title)}${st === 'done' ? ' <span class="pill on">✅ સેવ થયું</span>' : st === 'cancel' ? ' <span class="pill off">રદ</span>' : ''}</div>
    <table>${a.show.map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(String(v))}</b></td></tr>`).join('')}</table>
    ${st === 'done' && a.result ? `<div class="ai-card-r">Entry No: <b>${esc(a.result)}</b></div>` : ''}
    ${st === 'err' ? `<div class="ai-card-e">⚠️ ${esc(a.err)}</div>` : ''}
    ${st === 'new' || st === 'err' ? `<div class="ai-card-a"><button type="button" class="btn small primary" data-aisave="${mi},${ai}">✅ હા, સેવ કરો</button><button type="button" class="btn small" data-aicancel="${mi},${ai}">✖ રદ કરો</button></div>` : ''}</div>`;
}
/* the confirmed entry is saved from the browser with the user's own login, through the same database rules as the pages */
async function aiExec(a) {
  switch (a.type) {
    case 'add_material': {
      if (a.data.category && !(S.categories || []).some(c => c.name === a.data.category)) { try { await q(sb.from('categories').insert({ name: a.data.category })); } catch (e) {} }
      await q(sb.from('materials').insert(a.data)); return a.data.name + ' ' + size(a.data.size_mm);
    }
    case 'edit_material': await q(sb.from('materials').update(a.data).eq('id', a.id)); return 'Updated';
    case 'stock_in': return rpc('add_purchase', a.data);
    case 'issue': return rpc('create_issue', a.data);
    case 'return': return rpc('settle_issue_line', a.data);
    default: throw new Error('Unknown entry type');
  }
}
async function aiSave(btn, mi, ai) {
  const a = AI.msgs[mi]?.actions?.[ai]; if (!a || a.state === 'done' || a.saving) return;
  a.saving = true; btn.disabled = true; btn.textContent = 'સેવ થાય છે…';
  try {
    const no = await aiExec(a);
    a.state = 'done'; a.result = no;
    const note = { role: 'assistant', content: `✅ ${a.title} સેવ થયું${no && no !== 'Updated' ? ' – ' + no : ''}.` };
    AI.msgs.push(note); aiPersistActions(AI.msgs[mi]); aiPersist(note);
    toast(`${a.title} સેવ થયું`, 'ok');
    try { await loadMasters(); route(); } catch (e) {}
  } catch (e) { a.state = 'err'; a.err = errMsg(e); aiPersistActions(AI.msgs[mi]); }
  a.saving = false; aiRender();
}
async function aiAsk(text) {
  text = String(text || '').trim(); if (!text || AI.busy) return;
  const um = { role: 'user', content: text };
  AI.msgs.push(um); AI.busy = true; AI.view = 'chat'; aiRender(); aiPersist(um);
  try {
    const { data } = await sb.auth.getSession();
    const r = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (data.session?.access_token || '') },
      body: JSON.stringify({ messages: AI.msgs.slice(-12).map(m => ({ role: m.role, content: m.content + (m.actions ? '\n[entries shown for confirmation: ' + m.actions.map(a => a.title + ' – ' + (a.state === 'done' ? 'SAVED ' + (a.result || '') : a.state === 'cancel' ? 'CANCELLED' : 'NOT SAVED YET')).join('; ') + ']' : '') })) }) });
    const j = await r.json().catch(() => ({}));
    const bm = { role: 'assistant', content: r.ok ? (j.reply || '…') : '⚠️ ' + (j.error || `Error ${r.status}`), actions: r.ok && Array.isArray(j.actions) && j.actions.length ? j.actions : undefined };
    AI.msgs.push(bm); if (r.ok) aiPersist(bm);
  } catch (e) { AI.msgs.push({ role: 'assistant', content: '⚠️ ' + e.message }); }
  AI.busy = false; aiRender();
}

/* ---------- voice typing for the AI box ----------
   1) Browser speech recognition (Chrome / Edge / Android / iPhone Safari): live text while speaking.
   2) Other browsers: record audio, server turns it into text with OpenAI (api/transcribe). */
const VOICE = { rec: null, media: null, chunks: [], on: false, base: '' };
function voiceUI(on, msg) {
  VOICE.on = on;
  $('#aiMic').classList.toggle('rec', on);
  $('#aiVoiceBar').classList.toggle('hidden', !on && !msg);
  if (msg) $('#aiVoiceTxt').textContent = msg;
  if (!on && msg) setTimeout(() => { if (!VOICE.on) $('#aiVoiceBar').classList.add('hidden'); }, 2500);
}
function voiceStart() {
  if (VOICE.on) return voiceStop();
  const lang = $('#aiLang').value;
  try { localStorage.setItem('aiLang', lang); } catch (e) {}
  const input = $('#aiInput');
  VOICE.base = input.value ? input.value.trim() + ' ' : '';
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (SR) {
    const rec = new SR(); VOICE.rec = rec;
    rec.lang = lang; rec.interimResults = true; rec.continuous = true;
    let finalText = '';
    rec.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript + ' ';
        else interim += e.results[i][0].transcript;
      }
      input.value = (VOICE.base + finalText + interim).trimStart();
    };
    rec.onerror = e => voiceUI(false, e.error === 'not-allowed' ? 'Mic ની પરવાનગી આપો (browser settings)' : 'Voice error: ' + e.error);
    rec.onend = () => { if (VOICE.rec === rec) { VOICE.rec = null; voiceUI(false); input.focus(); } };
    rec.start(); voiceUI(true, 'સાંભળું છું… બોલો');
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('આ browser માં mic ચાલતું નથી. Chrome વાપરો.', 'err');
  navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
    const mr = new MediaRecorder(stream); VOICE.media = mr; VOICE.chunks = [];
    mr.ondataavailable = e => e.data.size && VOICE.chunks.push(e.data);
    mr.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      voiceUI(true, 'લખાણ બનાવું છું…'); $('#aiMic').classList.remove('rec');
      try {
        const blob = new Blob(VOICE.chunks, { type: mr.mimeType || 'audio/webm' });
        const b64 = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
        const { data } = await sb.auth.getSession();
        const res = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (data.session?.access_token || '') },
          body: JSON.stringify({ audio: b64, mime: blob.type, lang: lang.slice(0, 2) }) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(j.error || 'Error ' + res.status);
        input.value = (VOICE.base + (j.text || '')).trim();
        voiceUI(false); input.focus();
      } catch (e) { voiceUI(false, '⚠️ ' + e.message); }
    };
    mr.start(); voiceUI(true, 'સાંભળું છું… બોલીને Stop દબાવો');
    setTimeout(() => { if (VOICE.media === mr && mr.state === 'recording') voiceStop(); }, 60000);
  }).catch(() => voiceUI(false, 'Mic ની પરવાનગી આપો (browser settings)'));
}
function voiceStop() {
  if (VOICE.rec) { const r = VOICE.rec; r.stop(); }
  if (VOICE.media && VOICE.media.state === 'recording') { VOICE.media.stop(); VOICE.media = null; return; }
  voiceUI(false);
}

function initAI() {
  $('#aiFab').classList.remove('hidden');
  if (initAI.done) return; initAI.done = true;
  $('#aiFab').onclick = async () => { $('#aiPanel').classList.remove('hidden'); $('#aiFab').classList.add('hidden'); aiRender(); $('#aiInput').focus(); await aiLoadLatest(); };
  $('#aiNew').onclick = aiNewChat;
  $('#aiHist').onclick = () => AI.view === 'hist' ? (AI.view = 'chat', aiRender()) : aiShowHistory();
  $('#aiClose').onclick = () => { if (VOICE.on) voiceStop(); $('#aiPanel').classList.add('hidden'); $('#aiFab').classList.remove('hidden'); };
  $('#aiForm').onsubmit = e => { e.preventDefault(); if (VOICE.on) voiceStop(); const v = $('#aiInput').value; $('#aiInput').value = ''; aiAsk(v); };
  $('#aiInput').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#aiForm').requestSubmit(); } });
  try { const l = localStorage.getItem('aiLang'); if (l) $('#aiLang').value = l; } catch (e) {}
  $('#aiMic').onclick = voiceStart;
  $('#aiVoiceStop').onclick = voiceStop;
}

/* =====================================================================
   AUTH
   ===================================================================== */

/* login id: a 10-digit mobile number is stored as <number>@jalaram.local */
const MOBILE_DOMAIN = '@jalaram.local';
function loginEmail(v) {
  const t = String(v || '').trim().toLowerCase();
  const digits = t.replace(/[\s\-+]/g, '').replace(/^91(?=\d{10}$)/, '');
  return /^\d{10}$/.test(digits) ? digits + MOBILE_DOMAIN : t;
}
const showLogin = e => String(e || '').endsWith(MOBILE_DOMAIN) ? e.replace(MOBILE_DOMAIN, '') : e;
$('#authForm').onsubmit = async e => {
  e.preventDefault();
  const d = formData(e.target), msg = $('#authMsg'), btn = $('#authBtn');
  msg.className = 'msg'; msg.textContent = 'Please wait…'; btn.disabled = true;
  try {
    const { error } = await sb.auth.signInWithPassword({ email: loginEmail(d.email), password: d.password });
    if (error) throw error;
    msg.textContent = '';
  } catch (err) { msg.className = 'msg err'; msg.textContent = /invalid login/i.test(err.message) ? 'મોબાઇલ નંબર / email અથવા password ખોટો છે' : err.message; }
  finally { btn.disabled = false; }
};
$('#logoutBtn').onclick = () => { AI.msgs = []; AI.chatId = null; AI.loaded = false; sb.auth.signOut(); };
$('#pendingLogout').onclick = () => sb.auth.signOut();

async function onSession(session) {
  S.session = session;
  ['auth', 'pending', 'app'].forEach(id => $('#' + id).classList.add('hidden'));
  $('#aiFab').classList.add('hidden'); $('#aiPanel').classList.add('hidden'); AI.msgs = [];
  if (!session) { $('#auth').classList.remove('hidden'); return; }
  const email = session.user.email.toLowerCase();
  const ok = await rpc('is_app_user').catch(() => false);
  if (!ok) { $('#pendingEmail').textContent = showLogin(email); $('#pending').classList.remove('hidden'); return; }
  const me = (await q(sb.from('app_users').select('*').eq('email', email)))[0];
  S.me = me; S.isAdmin = me?.role === 'admin';
  $('#whoami').textContent = `${me?.full_name || showLogin(email)} · ${me?.role}`;
  $('#todayLbl').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  renderNav();
  $('#app').classList.remove('hidden');
  initAI();
  route();
}

let lastUser = undefined;
sb.auth.onAuthStateChange((event, session) => {
  const uid = session?.user?.id || null;
  if (uid === lastUser && event !== 'SIGNED_IN') return; // ignore token refreshes
  if (uid === lastUser && event === 'SIGNED_IN') return;
  lastUser = uid;
  setTimeout(() => onSession(session), 0);
});

/* =====================================================================
   KEYBOARD: the 4 arrow keys move anywhere in the software – menu, boxes, buttons, table buttons, links.
   ◀ ▶ ▲ ▼ go to the nearest item in that direction. Inside text, ◀ ▶ move the cursor and jump only at the
   start/end of the text. An open material list keeps ▲ ▼ for choosing; Alt+▼ opens a dropdown.
   Enter opens / presses the item that has the focus.
   ===================================================================== */
const NAV_SEL = 'a[href], button, input:not([type=hidden]):not([type=file]):not(.combo-native), select:not(.combo-native), textarea, summary, [tabindex="0"]';
function navFields(from) {
  const modalOpen = !$('#modal').classList.contains('hidden');
  const scope = modalOpen ? $('#modal') : (from && from.closest('#aiPanel')) || document.body;
  const W = innerWidth;
  return [...scope.querySelectorAll(NAV_SEL)].filter(x => {
    if (x.disabled || x.readOnly || x.tabIndex < 0 || x.closest('.hidden') || x.closest('#aiPanel.hidden')) return false;
    if (!modalOpen && x.closest('#modal')) return false;
    if (scope === document.body && (x.closest('#aiPanel') || x.id === 'aiFab')) return false;
    const r = x.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.right > 0 && r.left < W;   // visible, not an off-screen menu
  });
}
function navFocus(t) {
  t.focus({ preventScroll: true }); t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (t.tagName === 'INPUT' && /^(text|number|search|tel|email|)$/.test(t.type || '')) { try { t.select(); } catch (e) {} }
}
function navGo(el, dir) {
  const all = navFields(el); if (!all.length) return false;
  if (!el || !all.includes(el)) {                               // nothing chosen yet: start in the page
    const start = all.find(x => x.closest('#view') && x.matches('input,select,textarea')) || $('#nav a.active') || all[0];
    navFocus(start); return true;
  }
  const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let t = null, best = Infinity;
  const inSide = x => !!x.closest('#sidebar'), vert = dir === 'up' || dir === 'down';
  const pool = vert ? all.filter(x => inSide(x) === inSide(el)) : all;   // ▲ ▼ stay in the menu or in the page
  pool.forEach(x => {
    if (x === el) return;
    const q = x.getBoundingClientRect(), dx = q.left + q.width / 2 - cx, dy = q.top + q.height / 2 - cy;
    let main, side;
    if (dir === 'right') { if (q.left < r.right - 4 || dx <= 0) return; main = q.left - r.right; side = Math.abs(dy); }
    else if (dir === 'left') { if (q.right > r.left + 4 || dx >= 0) return; main = r.left - q.right; side = Math.abs(dy); }
    else if (dir === 'down') { if (q.top < r.bottom - 4 || dy <= 0) return; main = q.top - r.bottom; side = Math.abs(dx); }
    else { if (q.bottom > r.top + 4 || dy >= 0) return; main = r.top - q.bottom; side = Math.abs(dx); }
    // same row / column wins; then nearest
    const overlap = (dir === 'left' || dir === 'right') ? (q.bottom > r.top && q.top < r.bottom) : (q.right > r.left && q.left < r.right);
    if (!vert && !overlap && !inSide(el) && !inSide(x)) return;   // ◀ ▶ stay on the same row; row end goes on in reading order
    const score = Math.max(0, main) + side * (dir === 'left' || dir === 'right' ? 4 : 1.5) - (overlap ? 1e5 : 0);
    if (score < best) { best = score; t = x; }
  });
  if (dir === 'right' && el.closest('#sidebar') && !(t && t.closest('#sidebar'))) {   // menu ▶ : into the page, top first
    t = all.find(x => x.closest('#view') && x.matches('input,select,textarea')) || all.find(x => x.closest('#view')) || t;
  }
  if (!t && (dir === 'right' || dir === 'left')) {               // end of a row: go to next/previous in reading order
    const i = all.indexOf(el); t = dir === 'right' ? all[i + 1] : all[i - 1];
  }
  if (!t) return false;
  navFocus(t); return true;
}
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  const dirs = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }, dir = dirs[e.key];
  if (!dir) return;
  let el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) el = null;
  if (el) {
    if (el.id === 'aiInput' || el.closest('.combo-list')) return;
    if (!el.matches(NAV_SEL)) { if (el.closest('input,textarea,select,[contenteditable]')) return; el = null; }
  }
  if (el) {
    const tag = el.tagName, type = (el.type || '').toLowerCase();
    if (tag === 'TEXTAREA' && (dir === 'up' || dir === 'down')) return;
    if (dir === 'left' || dir === 'right') {
      const textLike = (tag === 'INPUT' && /^(text|search|tel|email|password|url)$/.test(type)) || tag === 'TEXTAREA';
      if (textLike) {
        const len = el.value.length, a = el.selectionStart, b = el.selectionEnd;
        const whole = a === 0 && b === len && len > 0;
        if (!whole && (dir === 'left' ? a > 0 || b > 0 : a < len || b < len)) return;
      }
    }
  }
  if (navGo(el, dir)) { e.preventDefault(); document.body.classList.add('kbnav'); }
  else if (el && el.matches('input[type=number], input[type=date], select')) e.preventDefault();   // never change a value by accident
});
document.addEventListener('mousedown', () => document.body.classList.remove('kbnav'));
document.addEventListener('touchstart', () => document.body.classList.remove('kbnav'), { passive: true });
