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
const size = v => `${n(v)} MM`;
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
    case 'size': return n(v);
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
  const [mats, mems, des, sups] = await Promise.all([
    fetchAll('materials', b => b.order('name').order('size_mm')),
    fetchAll('team_members', b => b.order('name')),
    fetchAll('designs', b => b.order('design_no')),
    fetchAll('suppliers', b => b.order('name')),
  ]);
  S.materials = mats; S.members = mems; S.designs = des; S.suppliers = sups;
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
    if (e.key === 'ArrowDown') { e.preventDefault(); if (list.classList.contains('hidden')) render(''); else move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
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
  ['Stock'],
  ['materials', '◈', 'Material Master'],
  ['vendors', '🏪', 'Vendors (વેપારી)'],
  ['order', '📲', 'WhatsApp Order'],
  ['stock-in', '↓', 'Material In-Stock'],
  ['stock-out', '↑', 'Material Out-Stock'],
  ['history', '☰', 'Material History'],
  ['Chain (ચેન)'],
  ['chains', '⛓', 'Chain Master'],
  ['cutting', '✂', 'Chain Cutting'],
  ['chain-stock', '🧩', 'Chain Pieces Stock'],
  ['chain-report', '📊', 'Chain ઘટ રિપોર્ટ'],
  ['Team (Stage 2)'],
  ['team', '👤', 'Team Members'],
  ['issue', '➜', 'Material Issue'],
  ['return', '↩', 'Material Return'],
  ['consumption', '✓', 'Consumption Entry'],
  ['accounts', '₹', 'Member Account'],
  ['Reports'],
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
  ['purchases', 'stock_outs', 'issue_items', 'returns', 'consumptions', 'materials', 'chains', 'chain_lots', 'cutting_jobs', 'cutting_returns', 'chain_piece_outs'].forEach(tb =>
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
  const [chainsAll, pieceStock] = await Promise.all([fetchAll('v_chain_stock', b => b.eq('active', true)), fetchAll('v_chain_piece_stock', b => b.eq('active', true))]);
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

  el.innerHTML = `
  <div class="stats">
    <div class="stat value"><div class="k">Stock Value in Company (₹)</div><div class="v">${money(stockValue)}</div><div class="s">available pieces × average purchase rate</div></div>
    ${chainsAll.length ? `<div class="stat value"><div class="k">⛓ Chain Value (₹)</div><div class="v">${money(sum(chainsAll, 'total_value'))}</div><div class="s">${fmt(sum(chainsAll, 'rolls_available'))} રોલ + ${fmt(sum(chainsAll, 'pieces_available'))} ટુકડા</div></div>` : ''}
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

  ${pieceStock.length ? `<div class="panel"><div class="panel-head"><h3>🧩 Chain Pieces Indicator</h3><a href="#/chain-stock" class="btn small">Chain Pieces Stock</a></div>${IND_LEGEND}${indicatorGroups(pieceStock, pieceCard)}</div>` : ''}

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
  $$('.ind[data-mat]', el).forEach(d => d.onclick = () => location.hash = '#/history/' + d.dataset.mat);
  $$('.ind[data-go]', el).forEach(d => d.onclick = () => location.hash = d.dataset.go);
  liveRefresh(() => PAGES.dashboard(el));
};

/* =====================================================================
   MATERIAL MASTER (with max stock capacity)
   ===================================================================== */
PAGES.materials = async (el) => {
  await loadMasters();
  const stock = await fetchAll('v_material_stock', b => b.order('name').order('size_mm'));
  el.innerHTML = `
  <div class="panel"><h3 id="matFormTitle">Add Material</h3><p class="sub">Each MM size is a separate stock item. Maximum Stock Capacity drives the colour indicator.</p>
    <form id="matForm"><input type="hidden" name="id">
      <div class="form-grid">
        <label>Material Name *<input name="name" required placeholder="Brass Ball" list="matNames"></label>
        <label>Size (MM) *<input name="size_mm" type="number" step="0.01" min="0" required placeholder="1"></label>
        <label>Category<input name="category" placeholder="Ball / Chain / Stone"></label>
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
  bindExport(el, 'mat', () => ({ title: 'Material Master', cols, rows }));
  $('#matReset').onclick = () => { $('#matForm').elements.id.value = ''; $('#matFormTitle').textContent = 'Add Material'; };
  $('#matForm').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(e.target);
    const rec = { name: d.name, size_mm: n(d.size_mm), category: d.category || null, rate_per_piece: n(d.rate_per_piece),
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
    const lines = items.map((it, i) => `${i + 1}. ${it.material} – ${n(it.size_mm)} MM – ${fmt(it.qty)} નંગ`).join('\n');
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
      const its = items.map(s => ({ material_id: s.id, material: s.name, size_mm: n(s.size_mm), qty: state[s.id].qty }));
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
    { k: 'items', l: 'Items', f: v => esc((v || []).map(i => `${i.material} ${i.size_mm} MM × ${fmt(i.qty)}`).join(', ')), x: v => (v || []).map(i => `${i.material} ${i.size_mm} MM x ${i.qty}`).join(', ') },
    { k: 'created_by', l: 'User' },
    { k: 'id', l: '', noExport: 1, f: (v, r) => `<a class="btn small" target="_blank" rel="noopener" href="${waLink(r.whatsapp, r.message)}">📲 ફરી મોકલો</a>` }];
  const drawHist = () => { $('#oHist').innerHTML = table(histCols, orders, { foot: false, empty: 'હજુ કોઈ ઓર્ડર મોકલ્યો નથી' }); };
  bindExport(el, 'poh', () => ({ title: 'WhatsApp Order History', cols: histCols, rows: orders }));
  $('#oAll').onchange = drawTable;
  drawTable(); drawHist();
};

/* =====================================================================
   CHAIN (roll based) – Chain Master + Roll In-Stock → Cutting → Pieces Stock → Wastage report
   ===================================================================== */
const inch = v => `${n(v)}"`;
const mtr = v => `${n(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })} m`;
const chainName = (name, mm) => `${name}${n(mm) ? ' ' + size(mm) : ''}`;
const IND_ORDER = ['red', 'orange', 'yellow', 'green', 'grey'];
const IND_LABEL = { red: '🔴 RED – 0–25% (Low stock)', orange: '🟠 ORANGE – 25–50%', yellow: '🟡 YELLOW – 50–75%', green: '🟢 GREEN – 75–100%', grey: '⚪ Max capacity not set' };
const IND_LEGEND = '<div class="legend"><span><i style="background:var(--red)"></i>0–25% RED</span><span><i style="background:var(--orange)"></i>25–50%</span><span><i style="background:var(--yellow)"></i>50–75%</span><span><i style="background:var(--green)"></i>75–100%</span><span><i style="background:var(--grey)"></i>Max નથી</span></div>';
function indicatorGroups(rows, card) {
  const sorted = [...rows].sort((a, b) => IND_ORDER.indexOf(colorOf(a.stock_pct)) - IND_ORDER.indexOf(colorOf(b.stock_pct)) || n(a.stock_pct) - n(b.stock_pct));
  return IND_ORDER.map(col => { const g = sorted.filter(r => colorOf(r.stock_pct) === col);
    return g.length ? `<div class="ind-group"><div class="ind-head c-${col}">${IND_LABEL[col]} <span class="muted">(${g.length})</span></div><div class="ind-grid">${g.map(card).join('')}</div></div>` : ''; }).join('');
}
const pieceCard = r => { const c = colorOf(r.stock_pct); return `<div class="ind c-${c}" data-go="#/chain-stock">
  <div class="t">🧩 ${esc(chainName(r.chain_name, r.chain_mm))} – <b>${inch(r.size_inch)}</b></div>
  <div class="bar"><span style="width:${Math.min(100, Math.max(0, n(r.stock_pct)))}%"></span></div>
  <div class="m"><span>${fmt(r.available)} / ${r.max_capacity ? fmt(r.max_capacity) : '—'} pcs</span><b>${r.stock_pct === null ? '—' : r.stock_pct + '%'}</b></div>
  <div class="m"><span>₹${n(r.piece_cost).toFixed(3)}/pc</span><span>${colorName[c]}</span></div></div>`; };
const rollCard = r => { const c = colorOf(r.stock_pct); return `<div class="ind c-${c}">
  <div class="t">⛓ ${esc(chainName(r.name, r.size_mm))}</div>
  <div class="bar"><span style="width:${Math.min(100, Math.max(0, n(r.stock_pct)))}%"></span></div>
  <div class="m"><span>${fmt(r.rolls_available)} / ${r.max_rolls ? fmt(r.max_rolls) : '—'} રોલ</span><b>${r.stock_pct === null ? '—' : r.stock_pct + '%'}</b></div>
  <div class="m"><span>≈ ${mtr(r.meters_available)}</span><span>${colorName[c]}</span></div></div>`; };

async function chainFlow(active) {
  const cs = await fetchAll('v_chain_stock', b => b.eq('active', true));
  const step = (key, href, icon, title, l1, l2) => `<a href="${href}" class="cf-step ${active === key ? 'on' : ''}"><span class="cf-i">${icon}</span><span><b>${title}</b><small>${l1}</small><small>${l2}</small></span></a>`;
  return `<div class="chain-flow">
    ${step('chains', '#/chains', '⛓', '1. Chain Master', `રોલ: <b>${fmt(sum(cs, 'rolls_available'))}</b> (≈ ${mtr(sum(cs, 'meters_available'))})`, `કિંમત: ${money(sum(cs, 'roll_value'))}`)}
    <span class="cf-arrow">➜</span>
    ${step('cutting', '#/cutting', '✂', '2. Chain Cutting', `કટિંગમાં: <b>${fmt(sum(cs, 'rolls_in_cutting'))} રોલ</b>`, `મજૂરી: ${money(sum(cs, 'labour_total'))}`)}
    <span class="cf-arrow">➜</span>
    ${step('chain-stock', '#/chain-stock', '🧩', '3. Chain Pieces', `ટુકડા: <b>${fmt(sum(cs, 'pieces_available'))}</b>`, `કિંમત: ${money(sum(cs, 'pieces_value'))}`)}
    <span class="cf-arrow">➜</span>
    ${step('chain-report', '#/chain-report', '📊', '4. ઘટ રિપોર્ટ', `સરેરાશ ઘટ: <b>${(() => { const r = cs.filter(c => c.avg_wastage_pct !== null); return r.length ? (sum(r, 'avg_wastage_pct') / r.length).toFixed(2) + '%' : '—'; })()}</b>`, 'વેપારી / કારીગર')}
    <div class="cf-total"><small>ચેનની કુલ કિંમત</small><b>${money(sum(cs, 'total_value'))}</b></div>
  </div>`;
}

/* ---------- 1. CHAIN MASTER + ROLL IN-STOCK ---------- */
PAGES.chains = async (el) => {
  await loadMasters();
  const [cs, lots, flow] = await Promise.all([
    fetchAll('v_chain_stock', b => b.order('name').order('size_mm')),
    fetchAll('v_chain_lots', b => b.order('created_at', { ascending: false })),
    chainFlow('chains'),
  ]);
  const active = cs.filter(c => c.active);
  el.innerHTML = `${flow}
  <div class="grid g2">
    <div class="panel"><h3 id="chTitle">ચેન ઉમેરો (Add Chain)</h3><p class="sub">સ્ટોક <b>રોલ</b> માં રહેશે. ઘટ મર્યાદા (%) થી વધુ ઘટ થાય તો job લાલ દેખાશે.</p>
      <form id="chForm"><input type="hidden" name="id"><div class="form-grid">
        <label>ચેનનું નામ *<input name="name" required placeholder="બોલ ચેન" list="chNames"></label>
        <label>Size (MM)<input name="size_mm" type="number" min="0" step="0.01" value="0"></label>
        <label>બિલ મુજબ મીટર / રોલ *<input name="bill_meters_per_roll" type="number" min="1" step="0.01" value="100" required></label>
        <label>ભાવ / રોલ (₹)<input name="rate_per_roll" type="number" min="0" step="0.01" value="0"></label>
        <label>Max Capacity (રોલ)<input name="max_rolls" type="number" min="0" step="1" value="0"></label>
        <label>ઘટ મર્યાદા (%)<input name="wastage_limit_pct" type="number" min="0" step="0.1" value="3"></label>
        <label>Main Vendor<select name="supplier_id">${supplierOptions()}</select></label>
        <label>Status<select name="active"><option value="true">Active</option><option value="false">Inactive</option></select></label>
      </div><datalist id="chNames">${[...new Set(cs.map(c => c.name))].map(x => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="form-actions"><button class="btn primary">Save Chain</button><button class="btn" type="reset" id="chReset">Clear</button></div></form></div>

    <div class="panel"><h3>⬇ રોલ In-Stock (માલ આવ્યો)</h3><p class="sub">રોલની સંખ્યા નાખો. <b>નમૂનો (વૈકલ્પિક):</b> ગમે તે 5 રોલ માપીને કુલ મીટર (અને વજન) નાખશો તો વેપારીની ઘટ અલગ દેખાશે.</p>
      <form id="lotForm"><div class="form-grid">
        <label>તારીખ *<input name="date" type="date" required value="${today()}"></label>
        <label>ચેન *<select name="chain_id" required><option value="">ચેન પસંદ કરો</option>${active.map(c => `<option value="${c.id}">${esc(chainName(c.name, c.size_mm))} – ${fmt(c.rolls_available)} રોલ</option>`).join('')}</select></label>
        <label>વેપારી (Vendor)<select name="supplier_id">${supplierOptions('', '— વેપારી પસંદ કરો —')}</select></label>
        <label>બીજો વેપારી (નામ)<input name="party" placeholder="યાદીમાં ન હોય તો"></label>
        <label>Bill No.<input name="bill"></label>
        <label>રોલ (સંખ્યા) *<input name="rolls" type="number" min="1" step="1" required placeholder="700"></label>
        <label>બિલ મુજબ મીટર / રોલ<input name="bill_m" type="number" min="1" step="0.01" value="100"></label>
        <label>ભાવ / રોલ (₹)<input name="rate" type="number" min="0" step="0.01" value="0"></label>
        <label>કુલ રકમ (₹)<input id="lotAmt" readonly></label>
      </div>
      <fieldset class="sample"><legend>નમૂનો ચેક (વૈકલ્પિક)</legend><div class="form-grid">
        <label>કેટલા રોલ માપ્યા<input name="s_rolls" type="number" min="1" step="1" placeholder="5"></label>
        <label>તે રોલના કુલ મીટર<input name="s_m" type="number" min="0.01" step="0.01" placeholder="475"></label>
        <label>તે રોલનું કુલ વજન (ગ્રામ)<input name="s_g" type="number" min="0.01" step="0.01" placeholder="1021"></label>
        <label>પરિણામ<input id="lotSample" readonly></label>
      </div></fieldset>
      <label>Remarks<input name="remarks"></label>
      <div class="form-actions"><button class="btn primary">Save Roll In-Stock</button></div></form></div>
  </div>
  ${active.length ? `<div class="panel"><div class="panel-head"><h3>⛓ Chain Roll Indicator</h3>${IND_LEGEND}</div>${indicatorGroups(active, rollCard)}</div>` : ''}
  <div class="panel"><div class="panel-head"><h3>Chain Master (${cs.length})</h3>${exportButtons('chm')}</div><p class="sub">રોલ → કટિંગ → ટુકડા → કિંમત, બધું એક લાઇનમાં.</p><div id="chTable"></div></div>
  <div class="panel"><div class="panel-head"><h3>રોલ In-Stock (Lots)</h3>${exportButtons('lot')}</div><div id="lotTable"></div></div>`;

  const cols = [{ k: 'name', l: 'Chain' }, { k: 'size_mm', l: 'MM', f: v => n(v) ? size(v) : '—', x: v => n(v) },
    { k: 'rolls_bought', l: 'આવેલા રોલ', f: 'num', total: 1 }, { k: 'rolls_sent', l: 'કટિંગમાં ગયા', f: 'num', total: 1 },
    { k: 'rolls_available', l: 'સ્ટોક રોલ', f: v => `<b>${fmt(v)}</b>`, x: v => v, numeric: 1, total: 1 },
    { k: 'stock_pct', l: 'Indicator', f: v => `<span class="pill dot c-${colorOf(v)}">${v === null ? '—' : v + '%'}</span>`, x: v => v === null ? '' : v + '%' },
    { k: 'avg_actual_m_per_roll', l: 'સાચા m/રોલ', f: v => v === null ? '—' : mtr(v), x: v => v ?? '', numeric: 1 },
    { k: 'avg_wastage_pct', l: 'સરેરાશ ઘટ', f: (v, r) => v === null ? '—' : `<b style="color:${n(v) > n(r.wastage_limit_pct) ? 'var(--red)' : 'var(--green)'}">${v}%</b>`, x: v => v ?? '', numeric: 1 },
    { k: 'pieces_available', l: 'ટુકડા', f: 'num', total: 1 }, { k: 'cost_per_good_m', l: '₹/સારો m', f: v => '₹' + n(v).toFixed(2), x: v => n(v), numeric: 1 },
    { k: 'total_value', l: 'કુલ કિંમત', f: 'money', total: 1 },
    { k: 'id', l: '', noExport: 1, f: v => `<div class="row-actions"><button class="btn small" data-edit="${v}">Edit</button>${S.isAdmin ? `<button class="btn small danger" data-delch="${v}">Delete</button>` : ''}</div>` }];
  $('#chTable').innerHTML = table(cols, cs, { empty: 'હજુ કોઈ ચેન નથી – ઉપર "ચેન ઉમેરો" થી શરૂ કરો' });
  const lcols = [{ k: 'lot_no', l: 'Lot No' }, { k: 'lot_date', l: 'Date', f: 'date' }, { k: 'chain_name', l: 'Chain' }, { k: 'supplier', l: 'વેપારી' }, { k: 'bill_no', l: 'Bill' },
    { k: 'rolls', l: 'રોલ', f: 'num', total: 1 }, { k: 'rolls_available', l: 'બાકી રોલ', f: 'num', total: 1 }, { k: 'rate_per_roll', l: '₹/રોલ', f: 'money' }, { k: 'amount', l: 'રકમ', f: 'money', total: 1 },
    { k: 'bill_meters_per_roll', l: 'બિલ m/રોલ', f: v => mtr(v), x: v => n(v), numeric: 1 },
    { k: 'actual_m_per_roll', l: 'નમૂનો m/રોલ', f: v => v === null ? '—' : mtr(v), x: v => v ?? '', numeric: 1 },
    { k: 'supplier_short_pct', l: 'વેપારીની ઘટ', f: v => v === null ? '—' : `<b style="color:${n(v) > 0 ? 'var(--orange)' : 'var(--green)'}">${v}%</b>`, x: v => v ?? '', numeric: 1 },
    { k: 'grams_per_meter', l: 'ગ્રામ/m', f: v => v === null ? '—' : n(v).toFixed(3), x: v => v ?? '', numeric: 1 }, { k: 'created_by', l: 'User' },
    ...(S.isAdmin ? [{ k: 'id', l: '', noExport: 1, f: v => `<button class="btn small danger" data-dellot="${v}">Delete</button>` }] : [])];
  $('#lotTable').innerHTML = table(lcols, lots, { empty: 'હજુ કોઈ રોલ આવ્યા નથી' });
  bindExport(el, 'chm', () => ({ title: 'Chain Master', cols, rows: cs }));
  bindExport(el, 'lot', () => ({ title: 'Chain Roll In-Stock', cols: lcols, rows: lots }));

  const f = $('#chForm');
  $$('[data-edit]', el).forEach(b => b.onclick = () => {
    const c = cs.find(x => x.id === Number(b.dataset.edit));
    ['id', 'name', 'size_mm', 'bill_meters_per_roll', 'rate_per_roll', 'max_rolls', 'wastage_limit_pct', 'supplier_id'].forEach(k => f.elements[k].value = c[k] ?? '');
    f.elements.active.value = String(c.active);
    $('#chTitle').textContent = 'Edit Chain: ' + chainName(c.name, c.size_mm); window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  $('#chReset').onclick = () => { f.elements.id.value = ''; $('#chTitle').textContent = 'ચેન ઉમેરો (Add Chain)'; };
  f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(f);
    const rec = { name: d.name, size_mm: n(d.size_mm), bill_meters_per_roll: n(d.bill_meters_per_roll) || 100, rate_per_roll: n(d.rate_per_roll), max_rolls: Math.trunc(n(d.max_rolls)),
      wastage_limit_pct: n(d.wastage_limit_pct), supplier_id: d.supplier_id ? Number(d.supplier_id) : null, active: d.active === 'true' };
    if (d.id) await q(sb.from('chains').update(rec).eq('id', d.id)); else await q(sb.from('chains').insert(rec));
    toast('Chain saved', 'ok'); route();
  }); };
  $$('[data-delch]', el).forEach(b => b.onclick = () => busy(b, async () => {
    if (!confirm('આ ચેન ડિલીટ કરવી છે? (ફક્ત ત્યારે જ થશે જ્યારે તેની કોઈ entry ન હોય)')) return;
    await q(sb.from('chains').delete().eq('id', b.dataset.delch)); toast('Chain deleted', 'ok'); route();
  }));

  const lf = $('#lotForm');
  const calc = () => {
    $('#lotAmt').value = money(n(lf.elements.rolls.value) * n(lf.elements.rate.value));
    const sr = n(lf.elements.s_rolls.value), sm = n(lf.elements.s_m.value), sg = n(lf.elements.s_g.value), bm = n(lf.elements.bill_m.value);
    $('#lotSample').value = sr && sm ? `${(sm / sr).toFixed(2)} m/રોલ · ઘટ ${((bm - sm / sr) / bm * 100).toFixed(2)}%${sg ? ` · ${(sg / sm).toFixed(3)} ગ્રામ/m` : ''}` : '';
  };
  $$('input', lf).forEach(i => i.addEventListener('input', calc));
  lf.elements.chain_id.onchange = () => {
    const c = cs.find(x => x.id === Number(lf.elements.chain_id.value));
    if (c) { lf.elements.rate.value = n(c.rate_per_roll); lf.elements.bill_m.value = n(c.bill_meters_per_roll); if (c.supplier_id) lf.elements.supplier_id.value = c.supplier_id; }
    calc();
  };
  lf.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(lf);
    if (!d.supplier_id && !d.party) throw new Error('વેપારી પસંદ કરો અથવા નામ લખો');
    const no = await rpc('add_chain_lot', { p_date: d.date, p_chain_id: Number(d.chain_id), p_supplier_id: d.supplier_id ? Number(d.supplier_id) : null, p_party: d.party || null,
      p_bill_no: d.bill || null, p_rolls: Math.trunc(n(d.rolls)), p_bill_m: n(d.bill_m), p_rate: n(d.rate),
      p_sample_rolls: d.s_rolls ? Math.trunc(n(d.s_rolls)) : null, p_sample_meters: d.s_m ? n(d.s_m) : null, p_sample_grams: d.s_g ? n(d.s_g) : null, p_remarks: d.remarks || null });
    toast(`Roll In-Stock saved: ${no}`, 'ok'); route();
  }); };
  $$('[data-dellot]', el).forEach(b => b.onclick = () => busy(b, async () => {
    if (!confirm('આ lot ડિલીટ કરવો છે?')) return; await rpc('delete_txn', { p_type: 'chain_lot', p_id: Number(b.dataset.dellot) }); toast('Deleted', 'ok'); route();
  }));
};

/* ---------- 2. CHAIN CUTTING ---------- */
PAGES.cutting = async (el) => {
  await loadMasters();
  const [lots, jobs, lines, sizes, flow] = await Promise.all([
    fetchAll('v_chain_lots', b => b.gt('rolls_available', 0).order('lot_date')),
    fetchAll('v_cutting_jobs', b => b.order('created_at', { ascending: false })),
    fetchAll('v_cutting_return_lines', b => b.order('created_at', { ascending: false })),
    fetchAll('chain_piece_sizes', b => b.order('size_inch')),
    chainFlow('cutting'),
  ]);
  const workers = [...new Set(jobs.map(j => j.worker_name))];
  const lastRate = w => jobs.find(j => j.worker_name === w)?.labour_per_roll;
  el.innerHTML = `${flow}
  ${lots.length || jobs.length ? '' : `<div class="min-alert">પહેલાં <a href="#/chains">Chain Master</a> માં ચેન ઉમેરો અને રોલ In-Stock નાખો.</div>`}
  <div class="grid g2">
    <div class="panel"><h3>✂ રોલ કટિંગમાં મોકલો</h3><p class="sub">જે lot માંથી રોલ મોકલો તે પસંદ કરો. મજૂરી = રોલ × દર રોલની મજૂરી.</p>
      <form id="cutForm"><div class="form-grid">
        <label>તારીખ *<input name="date" type="date" required value="${today()}"></label>
        <label>Lot (ચેન – વેપારી) *<select name="lot_id" required><option value="">Lot પસંદ કરો</option>${lots.map(l => `<option value="${l.id}">${esc(l.lot_no)} | ${esc(chainName(l.chain_name, l.chain_mm))} | ${esc(l.supplier || '')} | બાકી ${fmt(l.rolls_available)} રોલ</option>`).join('')}</select></label>
        <label>રોલ (સંખ્યા) *<input name="rolls" type="number" min="1" step="1" required></label>
        <label>કટિંગ કારીગર *<input name="worker" required list="workers"></label>
        <label>મજૂરી / રોલ (₹)<input name="labour" type="number" min="0" step="0.01" value="0"></label>
        <label>કુલ મજૂરી<input id="cutLab" readonly></label>
        <label>Remarks<input name="remarks"></label>
      </div><datalist id="workers">${workers.map(w => `<option value="${esc(w)}">`).join('')}</datalist>
      <p id="cutInfo" class="muted small"></p>
      <div class="form-actions"><button class="btn primary">Send for Cutting</button></div></form></div>

    <div class="panel"><h3>🧩 કટિંગથી પાછું આવ્યું</h3><p class="sub">ઇંચ પ્રમાણે ટુકડા અને <b>તૂટેલી ચેન (ભંગાર)</b> નાખો. ઘટ આપમેળે ગણાશે.</p>
      <form id="crForm"><div class="form-grid">
        <label>તારીખ *<input name="date" type="date" required value="${today()}"></label>
        <label>Cutting Job *<select name="job_id" required><option value="">Job પસંદ કરો</option>${jobs.map(j => `<option value="${j.id}">${esc(j.job_no)} | ${esc(chainName(j.chain_name, j.chain_mm))} | ${fmt(j.rolls)} રોલ | ${esc(j.worker_name)}${j.returns ? ' ✓' : ''}</option>`).join('')}</select></label>
        <label>ભંગાર (મીટર)<input name="scrap_m" type="number" min="0" step="0.01" placeholder="0"></label>
        <label>ભંગાર (ગ્રામ)<input name="scrap_g" type="number" min="0" step="0.01" placeholder="0"></label>
        <label>Remarks<input name="remarks"></label>
      </div>
      <div id="crInfo" class="calc-box"></div>
      <div class="lines" id="crLines"></div><datalist id="inchList"></datalist>
      <div class="form-actions"><button type="button" class="btn" id="crAdd">+ બીજી સાઇઝ</button><button class="btn primary">Save</button></div></form></div>
  </div>
  <div class="panel"><div class="panel-head"><h3>Cutting Jobs – ઘટનો હિસાબ</h3>${exportButtons('cj')}</div>
    <p class="sub">આવવા જોઈએ = રોલ × m/રોલ (નમૂનો હોય તો નમૂના મુજબ, નહીં તો બિલ મુજબ) · સારા = ઇંચ × ટુકડા × 0.0254 · ગુમ = આવવા જોઈએ − સારા − ભંગાર · ઘટ % = (આવવા જોઈએ − સારા) ÷ આવવા જોઈએ.</p><div id="cjTable"></div></div>
  <div class="panel"><div class="panel-head"><h3>પાછા આવેલા ટુકડા</h3>${exportButtons('cr')}</div><div id="crTable"></div></div>`;

  const cf = $('#cutForm');
  const lot = () => lots.find(l => l.id === Number(cf.elements.lot_id.value));
  const cutInfo = () => {
    const l = lot(), r = n(cf.elements.rolls.value);
    $('#cutLab').value = money(r * n(cf.elements.labour.value));
    $('#cutInfo').innerHTML = l ? `બાકી: <b>${fmt(l.rolls_available)} રોલ</b> · ${mtr(l.m_per_roll)}/રોલ ${l.actual_m_per_roll !== null ? '(નમૂના મુજબ)' : '(બિલ મુજબ)'} · આ job માં ≈ <b>${mtr(r * n(l.m_per_roll))}</b>` : '';
  };
  cf.elements.lot_id.onchange = cutInfo; cf.elements.rolls.oninput = cutInfo; cf.elements.labour.oninput = cutInfo;
  cf.elements.worker.oninput = () => { const r = lastRate(cf.elements.worker.value.trim()); if (r !== undefined && !n(cf.elements.labour.value)) { cf.elements.labour.value = n(r); cutInfo(); } };
  cf.elements.labour.onfocus = () => cf.elements.labour.select();
  cf.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(cf); const l = lot();
    if (l && Math.trunc(n(d.rolls)) > l.rolls_available) throw new Error(`આ lot માં ફક્ત ${fmt(l.rolls_available)} રોલ બાકી છે`);
    const no = await rpc('send_to_cutting', { p_date: d.date, p_lot_id: Number(d.lot_id), p_rolls: Math.trunc(n(d.rolls)), p_worker: d.worker, p_labour_per_roll: n(d.labour), p_remarks: d.remarks || null });
    toast(`Cutting job ${no} saved`, 'ok'); route();
  }); };

  const rf = $('#crForm');
  const job = () => jobs.find(j => j.id === Number(rf.elements.job_id.value));
  const info = () => {
    const j = job(); if (!j) { $('#crInfo').innerHTML = ''; return; }
    const good = n(j.good_m) + $$('.crl', rf).reduce((a, l) => a + n($('.ci', l).value) * n($('.cp', l).value) * 0.0254, 0);
    const gpm = lots.find(l => l.id === j.lot_id)?.grams_per_meter;
    const scrap = n(j.scrap_m) + n(rf.elements.scrap_m.value) + (gpm ? n(rf.elements.scrap_g.value) / n(gpm) : 0);
    const exp = n(j.expected_m), w = exp ? (exp - good) / exp * 100 : 0, miss = exp - good - scrap, over = w > n(j.wastage_limit_pct);
    $('#crInfo').innerHTML = `<div>આવવા જોઈએ <b>${mtr(exp)}</b></div><div>સારા ટુકડા <b>${mtr(good.toFixed(2))}</b></div><div>ભંગાર <b>${mtr(scrap.toFixed(2))}</b>${!gpm && n(rf.elements.scrap_g.value) ? ' <span class="muted">(ગ્રામ→m માટે lot નો નમૂનો જોઈએ)</span>' : ''}</div><div>ગુમ <b>${mtr(miss.toFixed(2))}</b></div><div class="${over ? 'bad' : 'good'}">ઘટ <b>${w.toFixed(2)}%</b> (મર્યાદા ${n(j.wastage_limit_pct)}%)</div>`;
  };
  rf.elements.job_id.onchange = () => {
    const j = job();
    $('#inchList').innerHTML = j ? sizes.filter(z => z.chain_id === j.chain_id).map(z => `<option value="${n(z.size_inch)}">`).join('') : '';
    info();
  };
  rf.elements.scrap_m.oninput = info; rf.elements.scrap_g.oninput = info;
  const addLine = () => {
    const d = document.createElement('div'); d.className = 'line crl'; d.style.gridTemplateColumns = '1fr 1fr 36px';
    d.innerHTML = `<label>સાઇઝ (ઇંચ)<input class="ci" type="number" min="0.01" step="0.01" list="inchList" placeholder="0.50"></label>
      <label>ટુકડા<input class="cp" type="number" min="1" step="1"></label><button type="button" class="x-btn">✕</button>`;
    $$('input', d).forEach(i => i.oninput = info);
    $('.x-btn', d).onclick = () => { if ($$('.crl', rf).length > 1) { d.remove(); info(); } };
    $('#crLines').appendChild(d);
  };
  $('#crAdd').onclick = addLine; addLine();
  rf.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(rf);
    const ls = $$('.crl', rf).map(l => ({ size_inch: n($('.ci', l).value), pieces: Math.trunc(n($('.cp', l).value)) })).filter(x => x.size_inch > 0 && x.pieces > 0);
    if (!ls.length && !n(d.scrap_m) && !n(d.scrap_g)) throw new Error('ટુકડા અથવા ભંગાર નાખો');
    const no = await rpc('add_cutting_return', { p_date: d.date, p_job_id: Number(d.job_id), p_lines: ls, p_scrap_meters: n(d.scrap_m), p_scrap_grams: n(d.scrap_g), p_remarks: d.remarks || null });
    toast(`Saved: ${no}`, 'ok'); route();
  }); };

  const jcols = [{ k: 'job_no', l: 'Job' }, { k: 'send_date', l: 'મોકલ્યા', f: 'date' }, { k: 'chain_name', l: 'Chain' }, { k: 'lot_no', l: 'Lot' }, { k: 'supplier', l: 'વેપારી' },
    { k: 'worker_name', l: 'કારીગર' }, { k: 'rolls', l: 'રોલ', f: 'num', total: 1 }, { k: 'labour_amount', l: 'મજૂરી', f: 'money', total: 1 },
    { k: 'expected_m', l: 'આવવા જોઈએ m', f: v => n(v).toLocaleString('en-IN'), x: v => n(v), numeric: 1, total: 1 },
    { k: 'pieces_received', l: 'ટુકડા', f: 'num', total: 1 }, { k: 'good_m', l: 'સારા m', f: v => n(v).toLocaleString('en-IN'), x: v => n(v), numeric: 1, total: 1 },
    { k: 'scrap_m', l: 'ભંગાર m', f: v => n(v).toLocaleString('en-IN'), x: v => n(v), numeric: 1, total: 1 },
    { k: 'missing_m', l: 'ગુમ m', f: v => v === null ? '—' : n(v).toLocaleString('en-IN'), x: v => v ?? '', numeric: 1 },
    { k: 'wastage_pct', l: 'ઘટ %', f: (v, r) => v === null ? '<span class="pill">કટિંગમાં</span>' : `<span class="pill ${r.over_limit ? 'bad' : 'ok'}">${v}%</span>`, x: v => v ?? 'pending' },
    { k: 'cost_per_good_m', l: '₹/સારો m', f: v => v === null ? '—' : '₹' + n(v).toFixed(2), x: v => v ?? '', numeric: 1 },
    ...(S.isAdmin ? [{ k: 'id', l: '', noExport: 1, f: v => `<button class="btn small danger" data-deljob="${v}">Delete</button>` }] : [])];
  $('#cjTable').innerHTML = table(jcols, jobs, { empty: 'હજુ કોઈ રોલ કટિંગમાં મોકલ્યા નથી' });
  const rcols = [{ k: 'return_no', l: 'Return' }, { k: 'return_date', l: 'Date', f: 'date' }, { k: 'job_no', l: 'Job' }, { k: 'worker_name', l: 'કારીગર' },
    { k: 'chain_name', l: 'Chain' }, { k: 'size_inch', l: 'સાઇઝ', f: v => inch(v), x: v => n(v) + ' inch' }, { k: 'pieces', l: 'ટુકડા', f: 'num', total: 1 },
    { k: 'created_by', l: 'User' }, ...(S.isAdmin ? [{ k: 'return_id', l: '', noExport: 1, f: v => `<button class="btn small danger" data-delret="${v}">Delete</button>` }] : [])];
  $('#crTable').innerHTML = table(rcols, lines, { empty: 'હજુ કંઈ પાછું આવ્યું નથી' });
  bindExport(el, 'cj', () => ({ title: 'Chain Cutting Jobs – Wastage', cols: jcols, rows: jobs }));
  bindExport(el, 'cr', () => ({ title: 'Chain Cutting Returns', cols: rcols, rows: lines }));
  const del = (sel, type, msg) => $$(sel, el).forEach(b => b.onclick = () => busy(b, async () => {
    if (!confirm(msg)) return; await rpc('delete_txn', { p_type: type, p_id: Number(Object.values(b.dataset)[0]) }); toast('Deleted', 'ok'); route();
  }));
  del('[data-deljob]', 'cutting', 'આ job ડિલીટ કરવો છે? રોલ પાછા lot માં આવશે.');
  del('[data-delret]', 'cutting_return', 'આ return (બધી સાઇઝ અને ભંગાર) ડિલીટ થશે. આગળ વધવું છે?');
};

/* ---------- 3. CHAIN PIECES STOCK ---------- */
PAGES['chain-stock'] = async (el) => {
  await loadMasters();
  const [pieces, outs, cs, flow] = await Promise.all([
    fetchAll('v_chain_piece_stock', b => b.order('chain_name').order('size_inch')),
    fetchAll('v_chain_piece_outs', b => b.order('created_at', { ascending: false })),
    fetchAll('chains', b => b.order('name')),
    chainFlow('chain-stock'),
  ]);
  const active = pieces.filter(p => p.active);
  el.innerHTML = `${flow}
  <div class="panel"><div class="panel-head"><h3>🧩 Chain Pieces Indicator</h3>${IND_LEGEND}</div>
    ${active.length ? indicatorGroups(active, pieceCard) : '<div class="empty">હજુ કોઈ ટુકડા નથી. <a href="#/cutting">Chain Cutting</a> માં "પાછું આવ્યું" ની entry કરો.</div>'}</div>
  <div class="panel"><div class="panel-head"><h3>ઇંચ પ્રમાણે ટુકડાનો સ્ટોક</h3>${exportButtons('cps')}</div>
    <p class="sub">Max Capacity નાખી Save દબાવો. ટુકડાની કિંમત = ઇંચ × 0.0254 × (ચેન + મજૂરી) ÷ સારા મીટર – એટલે ઘટનો ખર્ચ પણ આવી જાય છે.</p><div id="cpsTable"></div>
    <details class="add-size"><summary>+ નવી સાઇઝ / જૂના પડેલા ટુકડા ઉમેરો</summary>
      <form id="szForm" class="form-grid" style="margin-top:10px">
        <label>ચેન *<select name="chain_id" required><option value="">ચેન પસંદ કરો</option>${cs.map(c => `<option value="${c.id}">${esc(chainName(c.name, c.size_mm))}</option>`).join('')}</select></label>
        <label>સાઇઝ (ઇંચ) *<input name="size_inch" type="number" min="0.01" step="0.01" required></label>
        <label>Opening Stock (ટુકડા)<input name="opening_stock" type="number" min="0" step="1" value="0"></label>
        <label>Max Capacity<input name="max_capacity" type="number" min="0" step="1" value="0"></label>
        <label>&nbsp;<button class="btn primary">Add Size</button></label>
      </form></details></div>
  <div class="panel"><h3>ટુકડા વપરાશ (Pieces Out)</h3>
    <form id="poForm"><div class="form-grid">
      <label>તારીખ *<input name="date" type="date" required value="${today()}"></label>
      <label>ચેન – સાઇઝ *<select name="size_id" required><option value="">સાઇઝ પસંદ કરો</option>${active.map(p => `<option value="${p.id}">${esc(chainName(p.chain_name, p.chain_mm))} – ${inch(p.size_inch)} | stock ${fmt(p.available)}</option>`).join('')}</select></label>
      <label>ટુકડા *<input name="pieces" type="number" min="1" step="1" required></label>
      <label>Team Member<select name="member_id">${memberOptions('', { placeholder: '— (optional) —' })}</select></label>
      <label>Design No<input name="design_no" list="designList"></label>
      <label>Purpose<input name="purpose" placeholder="Production / Sample"></label>
    </div>${designDatalist()}<div class="form-actions"><button class="btn primary">Save Pieces Out</button></div></form></div>
  <div class="panel"><div class="panel-head"><h3>Pieces Out Entries</h3>${exportButtons('cpo')}</div><div id="poTable"></div></div>`;

  const scols = [{ k: 'chain_name', l: 'Chain' }, { k: 'chain_mm', l: 'MM', f: v => n(v) ? size(v) : '—', x: v => n(v) }, { k: 'size_inch', l: 'સાઇઝ', f: v => `<b>${inch(v)}</b>`, x: v => n(v) + ' inch' },
    { k: 'opening_stock', l: 'Opening', f: (v, r) => `<input type="number" min="0" step="1" class="cps-open" data-id="${r.id}" value="${v}" style="width:90px">`, x: v => v, numeric: 1 },
    { k: 'received', l: 'કટિંગથી આવ્યા', f: 'num', total: 1 }, { k: 'used', l: 'વપરાયા', f: 'num', total: 1 },
    { k: 'available', l: 'સ્ટોક', f: v => `<b>${fmt(v)}</b>`, x: v => v, numeric: 1, total: 1 },
    { k: 'max_capacity', l: 'Max Capacity', f: (v, r) => `<input type="number" min="0" step="1" class="cps-max" data-id="${r.id}" value="${v}" style="width:100px">`, x: v => v, numeric: 1 },
    { k: 'stock_pct', l: 'Indicator', f: v => `<span class="pill dot c-${colorOf(v)}">${v === null ? '—' : v + '%'}</span>`, x: v => v === null ? '' : v + '%' },
    { k: 'piece_cost', l: '₹ / ટુકડો', f: v => '₹' + n(v).toFixed(4), x: v => n(v), numeric: 1 }, { k: 'stock_value', l: 'કિંમત', f: 'money', total: 1 },
    { k: 'id', l: '', noExport: 1, f: v => `<button class="btn small" data-save="${v}">Save</button>` }];
  $('#cpsTable').innerHTML = table(scols, pieces, { empty: 'હજુ કોઈ સાઇઝ નથી' });
  $$('[data-save]', el).forEach(b => b.onclick = () => busy(b, async () => {
    const id = b.dataset.save;
    await q(sb.from('chain_piece_sizes').update({ max_capacity: Math.trunc(n($(`.cps-max[data-id="${id}"]`, el).value)), opening_stock: Math.trunc(n($(`.cps-open[data-id="${id}"]`, el).value)) }).eq('id', id));
    toast('Saved', 'ok'); route();
  }));
  $('#szForm').onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(e.target);
    await q(sb.from('chain_piece_sizes').insert({ chain_id: Number(d.chain_id), size_inch: Math.round(n(d.size_inch) * 100) / 100, opening_stock: Math.trunc(n(d.opening_stock)), max_capacity: Math.trunc(n(d.max_capacity)) }));
    toast('Size added', 'ok'); route();
  }); };
  const pf = $('#poForm');
  pf.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(pf); const p = pieces.find(x => x.id === Number(d.size_id));
    if (p && Math.trunc(n(d.pieces)) > p.available) throw new Error(`ટુકડા ઓછા છે: ${fmt(p.available)} છે`);
    const no = await rpc('add_piece_out', { p_date: d.date, p_size_id: Number(d.size_id), p_pieces: Math.trunc(n(d.pieces)), p_member_id: d.member_id ? Number(d.member_id) : null, p_design_no: d.design_no || null, p_purpose: d.purpose || null, p_remarks: null });
    toast(`Saved: ${no}`, 'ok'); route();
  }); };
  const ocols = [{ k: 'txn_no', l: 'Txn' }, { k: 'out_date', l: 'Date', f: 'date' }, { k: 'chain_name', l: 'Chain' }, { k: 'size_inch', l: 'સાઇઝ', f: v => inch(v), x: v => n(v) + ' inch' },
    { k: 'pieces', l: 'ટુકડા', f: 'num', total: 1 }, { k: 'member_name', l: 'Team Member' }, { k: 'design_no', l: 'Design' }, { k: 'purpose', l: 'Purpose' }, { k: 'created_by', l: 'User' },
    ...(S.isAdmin ? [{ k: 'id', l: '', noExport: 1, f: v => `<button class="btn small danger" data-delpo="${v}">Delete</button>` }] : [])];
  $('#poTable').innerHTML = table(ocols, outs, { empty: 'હજુ કોઈ ટુકડા વપરાયા નથી' });
  $$('[data-delpo]', el).forEach(b => b.onclick = () => busy(b, async () => {
    if (!confirm('Delete this entry?')) return; await rpc('delete_txn', { p_type: 'piece_out', p_id: Number(b.dataset.delpo) }); toast('Deleted', 'ok'); route();
  }));
  bindExport(el, 'cps', () => ({ title: 'Chain Pieces Stock', cols: scols, rows: pieces }));
  bindExport(el, 'cpo', () => ({ title: 'Chain Pieces Out', cols: ocols, rows: outs }));
};

/* ---------- 4. WASTAGE REPORT: suppliers & workers ---------- */
PAGES['chain-report'] = async (el) => {
  const [sup, wk, flow] = await Promise.all([
    fetchAll('v_chain_supplier_report', b => b.order('supplier')),
    fetchAll('v_chain_worker_report', b => b.order('worker_name')),
    chainFlow('chain-report'),
  ]);
  el.innerHTML = `${flow}
  <div class="panel"><div class="panel-head"><h3>🏪 વેપારી રિપોર્ટ – કોણ પૂરા મીટર આપે છે?</h3>${exportButtons('rs')}</div>
    <p class="sub"><b>નમૂનો m/રોલ</b> = માલ આવ્યો ત્યારે માપેલા · <b>સારા m/રોલ</b> = કટિંગ પછી ટુકડામાં નીકળેલા · <b>₹/સારો m</b> = ચેનનો ખરેખર ભાવ (ઘટ સાથે, મજૂરી વગર).</p><div id="rsT"></div></div>
  <div class="panel"><div class="panel-head"><h3>✂ કારીગર રિપોર્ટ – કોની કેટલી ઘટ?</h3>${exportButtons('rw')}</div><div id="rwT"></div></div>`;
  const scols = [{ k: 'supplier', l: 'વેપારી' }, { k: 'chain_name', l: 'Chain' }, { k: 'lots', l: 'Lots', f: 'num' }, { k: 'rolls', l: 'રોલ', f: 'num', total: 1 }, { k: 'amount', l: 'રકમ', f: 'money', total: 1 },
    { k: 'bill_m_per_roll', l: 'બિલ m/રોલ', f: v => mtr(v), x: v => n(v), numeric: 1 },
    { k: 'sample_m_per_roll', l: 'નમૂનો m/રોલ', f: (v, r) => v === null ? '—' : `<b style="color:${n(v) < n(r.bill_m_per_roll) ? 'var(--orange)' : 'var(--green)'}">${mtr(v)}</b>`, x: v => v ?? '', numeric: 1 },
    { k: 'good_m_per_roll', l: 'સારા m/રોલ', f: v => v === null ? '—' : mtr(v), x: v => v ?? '', numeric: 1 },
    { k: 'chain_cost_per_good_m', l: '₹/સારો m', f: v => v === null ? '—' : '₹' + n(v).toFixed(2), x: v => v ?? '', numeric: 1 }];
  const wcols = [{ k: 'worker_name', l: 'કારીગર' }, { k: 'jobs', l: 'Jobs', f: 'num', total: 1 }, { k: 'rolls', l: 'રોલ', f: 'num', total: 1 }, { k: 'rolls_pending', l: 'બાકી રોલ', f: 'num', total: 1 },
    { k: 'labour', l: 'મજૂરી', f: 'money', total: 1 }, { k: 'expected_m', l: 'આવવા જોઈએ m', f: v => v === null ? '—' : n(v).toLocaleString('en-IN'), x: v => v ?? '', numeric: 1 },
    { k: 'good_m', l: 'સારા m', f: v => n(v).toLocaleString('en-IN'), x: v => n(v), numeric: 1 }, { k: 'scrap_m', l: 'ભંગાર m', f: v => n(v).toLocaleString('en-IN'), x: v => n(v), numeric: 1 },
    { k: 'missing_m', l: 'ગુમ m', f: v => v === null ? '—' : n(v).toLocaleString('en-IN'), x: v => v ?? '', numeric: 1 },
    { k: 'wastage_pct', l: 'ઘટ %', f: v => v === null ? '—' : `<b>${v}%</b>`, x: v => v ?? '', numeric: 1 }];
  $('#rsT').innerHTML = table(scols, sup, { empty: 'હજુ કોઈ રોલ આવ્યા નથી' });
  $('#rwT').innerHTML = table(wcols, wk, { empty: 'હજુ કોઈ કટિંગ નથી' });
  bindExport(el, 'rs', () => ({ title: 'Chain Supplier Report', cols: scols, rows: sup }));
  bindExport(el, 'rw', () => ({ title: 'Chain Worker Wastage Report', cols: wcols, rows: wk }));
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
    { k: 'design_no', l: 'Design' }, { k: 'created_by', l: 'User' },
    { k: 'issue_id', l: '', noExport: 1, f: (v, r) => `<div class="row-actions"><button class="btn small" data-slip="${esc(r.issue_no)}">Slip</button>${S.isAdmin ? `<button class="btn small danger" data-del="${v}">Delete</button>` : ''}</div>` }];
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
PAGES.return = async (el) => {
  await loadMasters();
  const recent = await fetchAll('v_returns', b => b.order('created_at', { ascending: false }));
  el.innerHTML = `
  <div class="panel"><h3>Material Return Entry</h3><p class="sub">Only material actually received back is added to Available Stock. It can then be issued to any other team member.</p>
    <form id="rForm"><div class="form-grid">
      <label>Return Date *<input name="date" type="date" required value="${today()}"></label>
      <label>Team Member Name *<select name="member_id" required>${memberOptions('', { activeOnly: false })}</select></label>
      <label>Remarks<input name="remarks"></label>
    </div>
    <div id="rLines" class="muted">Select a team member to see the material pending with them.</div>
    <div class="form-actions"><button class="btn primary">Save Return</button></div></form></div>
  <div class="panel"><div class="panel-head"><h3>Return Entries</h3>${exportButtons('ret')}</div><div id="rTable"></div></div>`;
  const f = $('#rForm');
  f.elements.member_id.onchange = async () => {
    const id = f.elements.member_id.value; if (!id) return;
    const lines = await pendingLines(id);
    $('#rLines').innerHTML = lines.length ? table([
      { k: 'issue_no', l: 'Issue Number' }, { k: 'issue_date', l: 'Issue Date', f: 'date' }, { k: 'material_name', l: 'Material Name' }, { k: 'size_mm', l: 'Size', f: 'size' },
      { k: 'issued', l: 'Issued', f: 'num' }, { k: 'used', l: 'Used', f: 'num' }, { k: 'returned', l: 'Returned', f: 'num' }, { k: 'pending', l: 'Pending', f: 'num' },
      { k: 'issue_item_id', l: 'Return Quantity', f: (v, r) => `<input type="number" class="rq" data-item="${v}" min="0" max="${r.pending}" step="1" placeholder="0" style="width:110px">` }],
      lines, { foot: false }) : '<div class="empty">No material is pending with this team member.</div>';
  };
  f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(f);
    const ent = $$('.rq', f).map(i => ({ item: Number(i.dataset.item), qty: Math.trunc(n(i.value)), max: n(i.max) })).filter(x => x.qty > 0);
    if (!ent.length) throw new Error('Enter return quantity in at least one line');
    const bad = ent.find(x => x.qty > x.max); if (bad) throw new Error(`Return quantity ${bad.qty} is more than pending ${bad.max}`);
    const nos = [];
    for (const x of ent) nos.push(await rpc('add_return', { p_date: d.date, p_issue_item_id: x.item, p_qty: x.qty, p_remarks: d.remarks || null }));
    toast(`Return saved: ${nos.join(', ')}`, 'ok'); route();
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
   MATERIAL CONSUMPTION ENTRY (design-wise, multiple designs per line)
   ===================================================================== */
PAGES.consumption = async (el) => {
  await loadMasters();
  const recent = await fetchAll('v_consumptions', b => b.order('created_at', { ascending: false }));
  el.innerHTML = `
  <div class="panel"><h3>Material Consumption Entry</h3><p class="sub">Enter where and how much the team member actually used. If one material went into several designs, add one row per design.</p>
    <form id="cForm"><div class="form-grid">
      <label>Consumption Date *<input name="date" type="date" required value="${today()}"></label>
      <label>Team Member Name *<select name="member_id" required>${memberOptions('', { activeOnly: false })}</select></label>
      <label>Issue Number / Material / Size *<select name="issue_item" required><option value="">Select team member first</option></select></label>
      <label>Pending with member<input id="cPending" readonly></label>
    </div>${designDatalist()}
    <h3 style="margin-top:6px">Designs</h3>
    <div id="cRows" class="lines"></div>
    <div class="form-actions"><button type="button" class="btn" id="cAdd">+ Add another design</button><button class="btn primary">Save Consumption</button></div></form></div>
  <div class="panel"><div class="panel-head"><h3>Consumption Entries</h3>${exportButtons('con')}</div><div id="cTable"></div></div>`;
  const f = $('#cForm'); let lines = [];
  const cur = () => lines.find(l => l.issue_item_id === Number(f.elements.issue_item.value));
  f.elements.member_id.onchange = async () => {
    const id = f.elements.member_id.value; lines = id ? await pendingLines(id) : [];
    f.elements.issue_item.innerHTML = lines.length ? '<option value="">Select issued material</option>' + lines.map(l =>
      `<option value="${l.issue_item_id}">${esc(l.issue_no)} | ${esc(l.material_name)} ${size(l.size_mm)} | pending ${fmt(l.pending)}</option>`).join('')
      : '<option value="">No pending material with this member</option>';
    $('#cPending').value = '';
    f.elements.issue_item.dispatchEvent(new Event('change'));
    $$('.cb', f).forEach(i => i.value = memById(id)?.branch || '');
  };
  f.elements.issue_item.onchange = () => { const l = cur(); $('#cPending').value = l ? fmt(l.pending) + ' pcs' : ''; };
  const addRow = () => {
    const d = document.createElement('div'); d.className = 'line design';
    d.innerHTML = `<label>Design Number *<input class="cd" list="designList" required></label><label>Design Name<input class="cn"></label>
      <label>Actual Used Qty *<input class="cq" type="number" min="1" step="1" required></label>
      <label>Branch / Unit<input class="cb" list="cBranches" value="${esc(memById(f.elements.member_id.value)?.branch || '')}"></label>
      <label>Remarks<input class="cr"></label><button type="button" class="x-btn">✕</button>`;
    $('.cd', d).onchange = () => { const ds = S.designs.find(x => x.design_no.toUpperCase() === $('.cd', d).value.trim().toUpperCase()); if (ds && !$('.cn', d).value) $('.cn', d).value = ds.design_name || ''; };
    $('.x-btn', d).onclick = () => { if ($$('#cRows .line').length > 1) d.remove(); };
    $('#cRows').appendChild(d);
  };
  $('#cRows').insertAdjacentHTML('beforebegin', `<datalist id="cBranches">${branchList().map(b => `<option value="${esc(b)}">`).join('')}</datalist>`);
  $('#cAdd').onclick = addRow; addRow();
  f.onsubmit = e => { e.preventDefault(); busy(e.submitter, async () => {
    const d = formData(f); const l = cur(); if (!l) throw new Error('Select the issued material');
    const rows = $$('#cRows .line').map(r => ({ dn: $('.cd', r).value.trim(), name: $('.cn', r).value.trim(), qty: Math.trunc(n($('.cq', r).value)), br: $('.cb', r).value.trim(), rm: $('.cr', r).value.trim() })).filter(x => x.dn && x.qty > 0);
    if (!rows.length) throw new Error('Add at least one design with quantity');
    const tot = sum(rows, 'qty'); if (tot > l.pending) throw new Error(`Total used ${tot} is more than pending ${l.pending} with the team member`);
    const nos = [];
    for (const x of rows) nos.push(await rpc('add_consumption', { p_date: d.date, p_issue_item_id: l.issue_item_id, p_design_no: x.dn, p_design_name: x.name || null, p_qty: x.qty, p_branch: x.br || null, p_remarks: x.rm || null }));
    toast(`Consumption saved: ${nos.join(', ')}`, 'ok'); route();
  }); };
  const cols = [{ k: 'txn_no', l: 'Txn ID' }, { k: 'cons_date', l: 'Date', f: 'date' }, { k: 'member_name', l: 'Team Member' }, { k: 'issue_no', l: 'Issue No' },
    { k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'design_no', l: 'Design No' }, { k: 'design_name', l: 'Design Name' },
    { k: 'qty', l: 'Used Qty', f: 'num', total: 1 }, { k: 'cost', l: 'Cost', f: 'money', total: 1 }, { k: 'branch', l: 'Branch' }, { k: 'created_by', l: 'User' }, { k: 'remarks', l: 'Remarks' },
    ...(S.isAdmin ? [{ k: 'id', l: '', noExport: 1, f: v => `<button class="btn small danger" data-del="${v}">Delete</button>` }] : [])];
  $('#cTable').innerHTML = table(cols, recent);
  bindExport(el, 'con', () => ({ title: 'Material Consumption Report', cols, rows: recent }));
  bindDelete(el, 'consumption');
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
  return Object.values(g).sort((a, b) => a.design_no.localeCompare(b.design_no) || a.material_name.localeCompare(b.material_name) || n(a.size_mm) - n(b.size_mm));
}
const designCols = [{ k: 'design_no', l: 'Design Number' }, { k: 'design_name', l: 'Design Name' }, { k: 'material_name', l: 'Material Name' }, { k: 'size_mm', l: 'Material Size', f: 'size' },
  { k: 'issued', l: 'Total Issued Qty', f: 'num', total: 1 }, { k: 'used', l: 'Actual Used Qty', f: 'num', total: 1 }, { k: 'returned', l: 'Returned Qty', f: 'num', total: 1 },
  { k: 'cost', l: 'Total Material Cost', f: 'money', total: 1 }, { k: 'member_name', l: 'Team Member' }, { k: 'branch', l: 'Branch / Unit' }];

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
        rows = Object.values(g).sort((a, b) => (type === 'employee' ? a.member_name.localeCompare(b.member_name) : a.branch.localeCompare(b.branch)) || a.material_name.localeCompare(b.material_name) || n(a.size_mm) - n(b.size_mm));
        cols = [...(type === 'employee' ? [{ k: 'emp_code', l: 'Emp ID' }, { k: 'member_name', l: 'Team Member' }, { k: 'branch', l: 'Branch' }] : [{ k: 'branch', l: 'Branch / Unit' }]),
          { k: 'material_name', l: 'Material' }, { k: 'size_mm', l: 'Size', f: 'size' }, { k: 'issued', l: 'Issued', f: 'num', total: 1 }, { k: 'used', l: 'Used', f: 'num', total: 1 },
          { k: 'returned', l: 'Returned', f: 'num', total: 1 }, { k: 'pending', l: 'Pending', f: 'num', total: 1 }];
      }
    } else if (type === 'return') {
      rows = await fetchAll('v_returns', b => { b = dates(b, 'return_date'); if (br) b = b.eq('branch', br); return b.order('return_date'); });
      if (mem) { const m = memById(mem); rows = rows.filter(r => r.emp_code === m.emp_code); }
      if (mat) { const m = matById(mat); rows = rows.filter(r => r.material_name === m.name && n(r.size_mm) === n(m.size_mm)); }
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
const AI = { msgs: [], busy: false };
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
  box.innerHTML = (AI.msgs.length ? '' : `<div class="ai-msg bot"><p>નમસ્તે ${esc(S.me?.full_name || '')} 🙏<br>હું તમારા સ્ટોક, ટીમ, ડિઝાઇન અને રિપોર્ટ વિશે જવાબ આપી શકું છું.</p></div>
      <div class="ai-chips">${AI_SUGGEST.map(q => `<button type="button" class="ai-chip">${esc(q)}</button>`).join('')}</div>`)
    + AI.msgs.map(m => `<div class="ai-msg ${m.role === 'user' ? 'me' : 'bot'}">${m.role === 'user' ? `<p>${esc(m.content)}</p>` : mdLite(m.content)}</div>`).join('')
    + (AI.busy ? '<div class="ai-msg bot"><p class="ai-typing"><span></span><span></span><span></span></p></div>' : '');
  $$('.ai-chip', box).forEach(b => b.onclick = () => aiAsk(b.textContent));
  box.scrollTop = box.scrollHeight;
}
async function aiAsk(text) {
  text = String(text || '').trim(); if (!text || AI.busy) return;
  AI.msgs.push({ role: 'user', content: text }); AI.busy = true; aiRender();
  try {
    const { data } = await sb.auth.getSession();
    const r = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (data.session?.access_token || '') },
      body: JSON.stringify({ messages: AI.msgs.slice(-12) }) });
    const j = await r.json().catch(() => ({}));
    AI.msgs.push({ role: 'assistant', content: r.ok ? (j.reply || '…') : '⚠️ ' + (j.error || `Error ${r.status}`) });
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
  $('#aiFab').onclick = () => { $('#aiPanel').classList.remove('hidden'); $('#aiFab').classList.add('hidden'); aiRender(); $('#aiInput').focus(); };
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
$('#logoutBtn').onclick = () => sb.auth.signOut();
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
