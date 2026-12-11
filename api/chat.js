// Jalaram AI assistant – Vercel serverless function.
// The OpenAI key stays on the server (env OPENAI_KEY). Data is read with the signed-in user's
// Supabase token, so database security (RLS) applies.
// The assistant never writes to the database itself: "propose_*" tools only check the request and
// return a proposal. The browser shows it as a confirmation card and saves it only after the user taps "Save".

// sizes are text: "1", "1.5", "2X3"
const SZ = v => { let t = String(v ?? '').toUpperCase().replace(/[×*]/g, 'X').replace(/\s|MM/g, '').replace(/^0+(?=\d)/, ''); if (/^\d+\.\d+$/.test(t)) t = t.replace(/0+$/, '').replace(/\.$/, ''); return t; };
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://jzuqtatmamxwzbagblcn.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_ty439rYLLmUpks7VyqAEEw_LcVj766l';
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';
const MAX_ROWS = 300;

const norm = t => String(t ?? '').toLowerCase().replace(/[–—\-_,()]/g, ' ').replace(/\s+/g, ' ').trim();
const matches = (label, q) => {
  if (!q) return true;
  const l = norm(label), c = l.replace(/\s/g, '');
  return norm(q).split(' ').filter(Boolean).every(t => l.includes(t) || c.includes(t));
};
const r2 = v => Math.round(Number(v || 0) * 100) / 100;

async function db(token, path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  if (!res.ok) throw new Error(`Database error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}
async function isApproved(token) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_app_user`, {
    method: 'POST', body: '{}',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  return res.ok && (await res.json()) === true;
}
const dateFilter = (col, from, to) => (from ? `&${col}=gte.${from}` : '') + (to ? `&${col}=lte.${to}` : '');

/* ---------------- tools (read-only) ---------------- */
const TOOLS = {
  get_stock: {
    description: 'Current stock of materials: available in company, with team, max capacity, stock %, colour, rate and value in rupees. Use for stock, low stock, stock value questions.',
    parameters: { type: 'object', properties: {
      search: { type: 'string', description: 'material name and/or size, e.g. "c cut 3mm". Empty = all' },
      only_low: { type: 'boolean', description: 'only materials below 25% (RED)' } } },
    run: async (t, a) => {
      const rows = await db(t, 'v_material_stock?select=*&active=eq.true&order=name,size_mm');
      const col = p => p == null ? 'NO MAX CAPACITY' : p < 25 ? 'RED' : p < 50 ? 'ORANGE' : p < 75 ? 'YELLOW' : 'GREEN';
      const list = rows.filter(r => matches(`${r.name} ${r.size_mm} mm`, a.search))
        .filter(r => !a.only_low || (r.stock_pct != null && r.stock_pct < 25))
        .map(r => ({ material: r.name, size_mm: SZ(r.size_mm), available: r.available, with_team: r.with_team,
          opening: r.opening_stock, purchased: r.purchased, issued: r.issued, used: r.consumed, returned: r.returned, other_out: r.other_out,
          max_capacity: r.max_capacity, stock_pct: r.stock_pct, colour: col(r.stock_pct), avg_rate: Number(r.avg_rate),
          stock_value_rs: r2(r.available * r.avg_rate), team_value_rs: r2(r.with_team * r.avg_rate) }));
      return { count: list.length, total_stock_value_rs: r2(list.reduce((s, r) => s + r.stock_value_rs, 0)),
        total_with_team_value_rs: r2(list.reduce((s, r) => s + r.team_value_rs, 0)), materials: list.slice(0, MAX_ROWS) };
    },
  },
  get_member_accounts: {
    description: 'Team member material account: issued, actually used, returned and pending per material. Use for "how much is pending with X", member-wise usage.',
    parameters: { type: 'object', properties: { member: { type: 'string', description: 'member name or employee id; empty = all members' } } },
    run: async (t, a) => {
      const rows = (await db(t, 'v_member_account?select=*&order=member_name')).filter(r => matches(`${r.member_name} ${r.emp_code}`, a.member));
      const by = {};
      rows.forEach(r => {
        const m = by[r.member_id] ||= { member: r.member_name, emp_id: r.emp_code, branch: r.branch, issued: 0, used: 0, returned: 0, pending: 0, materials: [] };
        m.issued += r.issued; m.used += r.used; m.returned += r.returned; m.pending += r.pending;
        m.materials.push({ material: r.material_name, size_mm: SZ(r.size_mm), issued: r.issued, used: r.used, returned: r.returned, pending: r.pending });
      });
      return { members: Object.values(by) };
    },
  },
  get_team_members: {
    description: 'List of team members with employee id, mobile, branch, joining date and Active/Inactive status.',
    parameters: { type: 'object', properties: {} },
    run: async t => ({ members: await db(t, 'team_members?select=emp_code,name,mobile,branch,joining_date,status&order=name') }),
  },
  get_design_usage: {
    description: 'Design-wise material consumption: which material was used in which design, how many pieces, by whom, cost. Can filter by design, date range, material, member.',
    parameters: { type: 'object', properties: {
      design_no: { type: 'string' }, from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD' },
      material: { type: 'string' }, member: { type: 'string' } } },
    run: async (t, a) => {
      let rows = await db(t, `v_consumptions?select=*${dateFilter('cons_date', a.from, a.to)}&order=cons_date`);
      rows = rows.filter(r => (!a.design_no || norm(r.design_no).includes(norm(a.design_no))) &&
        matches(`${r.material_name} ${r.size_mm} mm`, a.material) && matches(`${r.member_name} ${r.emp_code}`, a.member));
      const g = {};
      rows.forEach(r => {
        const d = g[r.design_no] ||= { design_no: r.design_no, design_name: r.design_name, total_pieces: 0, total_cost_rs: 0, lines: {} };
        d.total_pieces += r.qty; d.total_cost_rs += Number(r.cost);
        const k = `${r.material_name}|${r.size_mm}|${r.member_name}`;
        const l = d.lines[k] ||= { material: r.material_name, size_mm: SZ(r.size_mm), member: r.member_name, branch: r.branch, pieces: 0, cost_rs: 0 };
        l.pieces += r.qty; l.cost_rs = r2(l.cost_rs + Number(r.cost));
      });
      return { designs: Object.values(g).map(d => ({ ...d, total_cost_rs: r2(d.total_cost_rs), lines: Object.values(d.lines) })) };
    },
  },
  get_issues: {
    description: 'Material issue lines (issue number, date, member, material, issued, used, returned, pending). Filter by member, material, dates or pending only.',
    parameters: { type: 'object', properties: {
      member: { type: 'string' }, material: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' },
      pending_only: { type: 'boolean' }, issue_no: { type: 'string' } } },
    run: async (t, a) => {
      let rows = await db(t, `v_issue_items?select=issue_no,issue_date,member_name,emp_code,branch,material_name,size_mm,issued,used,returned,pending,design_no,created_by${dateFilter('issue_date', a.from, a.to)}${a.pending_only ? '&pending=gt.0' : ''}&order=issue_date.desc`);
      rows = rows.filter(r => matches(`${r.member_name} ${r.emp_code}`, a.member) && matches(`${r.material_name} ${r.size_mm} mm`, a.material) &&
        (!a.issue_no || norm(r.issue_no).includes(norm(a.issue_no))));
      return { count: rows.length, lines: rows.slice(0, MAX_ROWS) };
    },
  },
  get_returns: {
    description: 'Material returned by team members, with dates.',
    parameters: { type: 'object', properties: { member: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } } },
    run: async (t, a) => {
      const rows = (await db(t, `v_returns?select=txn_no,return_date,member_name,emp_code,issue_no,material_name,size_mm,qty,remarks${dateFilter('return_date', a.from, a.to)}&order=return_date.desc`))
        .filter(r => matches(`${r.member_name} ${r.emp_code}`, a.member));
      return { count: rows.length, total_pieces: rows.reduce((s, r) => s + r.qty, 0), returns: rows.slice(0, MAX_ROWS) };
    },
  },
  get_purchases: {
    description: 'Material purchases (stock in): date, party, bill, pieces, rate, amount.',
    parameters: { type: 'object', properties: { party: { type: 'string' }, material: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' } } },
    run: async (t, a) => {
      const rows = (await db(t, `purchases?select=txn_no,purchase_date,party_name,bill_no,qty,rate,materials(name,size_mm)${dateFilter('purchase_date', a.from, a.to)}&order=purchase_date.desc`))
        .map(p => ({ txn_no: p.txn_no, date: p.purchase_date, party: p.party_name, bill: p.bill_no, material: p.materials?.name, size_mm: SZ(p.materials?.size_mm), pieces: p.qty, rate: Number(p.rate), amount_rs: r2(p.qty * p.rate) }))
        .filter(p => matches(p.party, a.party) && matches(`${p.material} ${p.size_mm} mm`, a.material));
      return { count: rows.length, total_pieces: rows.reduce((s, r) => s + r.pieces, 0), total_amount_rs: r2(rows.reduce((s, r) => s + r.amount_rs, 0)), purchases: rows.slice(0, MAX_ROWS) };
    },
  },
  get_material_history: {
    description: 'Full ledger of ONE material: purchase, issue, consumption, return, stock-out with running company balance.',
    parameters: { type: 'object', properties: { material: { type: 'string', description: 'material name and size, e.g. "plain paro 2mm"' } }, required: ['material'] },
    run: async (t, a) => {
      const mats = (await db(t, 'materials?select=id,name,size_mm')).filter(m => matches(`${m.name} ${m.size_mm} mm`, a.material));
      if (!mats.length) return { error: 'No material matches that name' };
      if (mats.length > 1) return { note: 'More than one material matches; ask which one', options: mats.map(m => `${m.name} ${SZ(m.size_mm)} MM`) };
      const rows = await db(t, `v_stock_ledger?select=txn_date,txn_no,txn_type,party,member,design_no,qty_in,qty_out,qty_used,balance,created_by&material_id=eq.${mats[0].id}&order=txn_date,created_at`);
      return { material: `${mats[0].name} ${SZ(mats[0].size_mm)} MM`, entries: rows.slice(-MAX_ROWS) };
    },
  },
};


/* ---------------- proposal tools (no writes; the user confirms in the app) ---------------- */
const todayIN = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
const UP = v => String(v ?? '').trim().toUpperCase();
const matName = m => `${m.name} ${SZ(m.size_mm)} MM`;
async function findMaterial(t, q, size) {
  const all = await db(t, 'v_material_stock?select=id,name,size_mm,category,rate_per_piece,max_capacity,available,active,avg_rate&order=name,size_mm');
  let list = all.filter(m => matches(`${m.name} ${m.size_mm} mm ${m.size_mm}mm`, q));
  if (size != null && size !== '') list = list.filter(m => SZ(m.size_mm) === SZ(size));
  if (list.length > 1) { const exact = list.filter(m => norm(`${m.name} ${SZ(m.size_mm)} mm`) === norm(q) || norm(`${m.name} ${SZ(m.size_mm)}mm`) === norm(q)); if (exact.length === 1) list = exact; }
  if (!list.length) return { error: `"${q}" નામનું કોઈ મટીરીયલ મળ્યું નહીં` };
  if (list.length > 1) return { error: 'એકથી વધુ મટીરીયલ મળ્યા, કયું?', options: list.slice(0, 15).map(matName) };
  return { m: list[0] };
}
async function findMember(t, q) {
  const all = await db(t, 'team_members?select=id,name,emp_code,status&order=name');
  let list = all.filter(x => matches(`${x.name} ${x.emp_code}`, q));
  if (list.length > 1) { const ex = list.filter(x => norm(x.name) === norm(q) || norm(x.emp_code) === norm(q)); if (ex.length) list = ex; }
  if (!list.length) return { error: `"${q}" નામનો ટીમ મેમ્બર મળ્યો નહીં` };
  if (list.length > 1) return { error: 'એકથી વધુ મેમ્બર મળ્યા, કયો?', options: list.map(x => `${x.name} (${x.emp_code})`) };
  if (list[0].status && list[0].status !== 'Active') return { error: `${list[0].name} Inactive છે` };
  return { x: list[0] };
}
async function findSupplier(t, q) {
  if (!q) return null;
  const all = await db(t, 'suppliers?select=id,name&order=name');
  const list = all.filter(x => matches(x.name, q));
  return list.length === 1 ? list[0] : (list.find(x => norm(x.name) === norm(q)) || null);
}
const PROPOSE = {
  propose_add_material: {
    description: 'Prepare a NEW material (one size) for Material Master. Does not save; the user confirms in the app.',
    parameters: { type: 'object', properties: {
      name: { type: 'string' }, size_mm: { type: 'string', description: 'size as text, e.g. "2", "1.5", "2X3"' }, category: { type: 'string' },
      rate_per_piece: { type: 'number' }, opening_stock: { type: 'integer' }, max_capacity: { type: 'integer' },
      vendor: { type: 'string', description: 'main vendor name (optional)' } }, required: ['name', 'size_mm'] },
    run: async (t, a) => {
      const name = UP(a.name), size = SZ(a.size_mm);
      if (!name || !size) return { error: 'નામ અને સાઇઝ (MM) જરૂરી છે' };
      const all = await db(t, 'materials?select=name,size_mm');
      if (all.some(m => UP(m.name) === name && SZ(m.size_mm) === size)) return { error: `${name} ${size} MM પહેલેથી Material Master માં છે` };
      const sup = await findSupplier(t, a.vendor);
      if (a.vendor && !sup) return { error: `"${a.vendor}" નામનો વેપારી Vendors માં નથી` };
      const rec = { name, size_mm: size, category: a.category ? UP(a.category) : null, rate_per_piece: Number(a.rate_per_piece || 0),
        opening_stock: Math.max(0, Math.trunc(a.opening_stock || 0)), max_capacity: Math.max(0, Math.trunc(a.max_capacity || 0)), active: true, supplier_id: sup?.id || null };
      return { type: 'add_material', title: 'નવું મટીરીયલ', data: rec,
        show: [['Material', name], ['Size', size + ' MM'], ['Category', rec.category || '—'], ['Rate/pc', '₹' + rec.rate_per_piece], ['Opening Stock', rec.opening_stock], ['Max Capacity', rec.max_capacity], ['Vendor', sup?.name || '—']] };
    },
  },
  propose_edit_material: {
    description: 'Prepare a change to an existing material (rate, max capacity, category, vendor, active, name). Does not save; the user confirms in the app.',
    parameters: { type: 'object', properties: {
      material: { type: 'string', description: 'existing material name and size, e.g. "c cut 3mm"' },
      new_name: { type: 'string' }, rate_per_piece: { type: 'number' }, max_capacity: { type: 'integer' }, category: { type: 'string' },
      vendor: { type: 'string' }, active: { type: 'boolean' } }, required: ['material'] },
    run: async (t, a) => {
      const f = await findMaterial(t, a.material); if (f.error) return f;
      const m = f.m, ch = {}, show = [['Material', matName(m)]];
      if (a.new_name) { ch.name = UP(a.new_name); show.push(['Name', `${m.name} → ${ch.name}`]); }
      if (a.rate_per_piece != null) { ch.rate_per_piece = Number(a.rate_per_piece); show.push(['Rate/pc', `₹${Number(m.rate_per_piece)} → ₹${ch.rate_per_piece}`]); }
      if (a.max_capacity != null) { ch.max_capacity = Math.max(0, Math.trunc(a.max_capacity)); show.push(['Max Capacity', `${m.max_capacity} → ${ch.max_capacity}`]); }
      if (a.category) { ch.category = UP(a.category); show.push(['Category', `${m.category || '—'} → ${ch.category}`]); }
      if (a.active != null) { ch.active = !!a.active; show.push(['Status', ch.active ? 'Active' : 'Inactive']); }
      if (a.vendor) { const sup = await findSupplier(t, a.vendor); if (!sup) return { error: `"${a.vendor}" નામનો વેપારી Vendors માં નથી` }; ch.supplier_id = sup.id; show.push(['Vendor', sup.name]); }
      if (!Object.keys(ch).length) return { error: 'શું બદલવું છે એ જણાવો' };
      return { type: 'edit_material', title: 'મટીરીયલ એડિટ', id: m.id, data: ch, show };
    },
  },
  propose_stock_in: {
    description: 'Prepare a purchase / stock-in entry. Rate defaults to the material rate. Does not save; the user confirms in the app.',
    parameters: { type: 'object', properties: {
      material: { type: 'string' }, qty: { type: 'integer' }, rate: { type: 'number' }, party: { type: 'string', description: 'vendor / party name' },
      bill_no: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD, default today' }, remarks: { type: 'string' } }, required: ['material', 'qty'] },
    run: async (t, a) => {
      const f = await findMaterial(t, a.material); if (f.error) return f;
      const qty = Math.trunc(a.qty || 0); if (qty <= 0) return { error: 'જથ્થો 0 થી વધુ હોવો જોઈએ' };
      if (!a.party) return { error: 'કયા વેપારી પાસેથી આવ્યું? (party name) પૂછો' };
      const sup = await findSupplier(t, a.party);
      const rate = a.rate != null ? Number(a.rate) : Number(f.m.rate_per_piece || 0), date = isDate(a.date) ? a.date : todayIN();
      const data = { p_date: date, p_material_id: f.m.id, p_party: sup?.name || UP(a.party), p_bill_no: a.bill_no || null, p_qty: qty, p_rate: rate, p_remarks: a.remarks || null };
      return { type: 'stock_in', title: 'સ્ટોક-ઇન (ખરીદી)', data,
        show: [['Date', date.split('-').reverse().join('-')], ['Material', matName(f.m)], ['Pieces', qty], ['Rate', '₹' + rate], ['Amount', '₹' + r2(qty * rate)], ['Party', data.p_party], ['Bill No', a.bill_no || '—'], ['Stock after', (f.m.available + qty) + ' pcs']] };
    },
  },
  propose_issue: {
    description: 'Prepare a material issue to one team member (one or more materials). Design number is fixed at issue time. Does not save; the user confirms in the app.',
    parameters: { type: 'object', properties: {
      member: { type: 'string' }, design_no: { type: 'string' }, date: { type: 'string' }, remarks: { type: 'string' },
      items: { type: 'array', items: { type: 'object', properties: { material: { type: 'string' }, qty: { type: 'integer' } }, required: ['material', 'qty'] } } },
      required: ['member', 'items'] },
    run: async (t, a) => {
      const mm = await findMember(t, a.member); if (mm.error) return mm;
      if (!Array.isArray(a.items) || !a.items.length) return { error: 'કયું મટીરીયલ અને કેટલું?' };
      const items = [], show = [], tot = {};
      for (const it of a.items) {
        const f = await findMaterial(t, it.material); if (f.error) return { ...f, item: it.material };
        const qty = Math.trunc(it.qty || 0); if (qty <= 0) return { error: `${matName(f.m)}: જથ્થો 0 થી વધુ હોવો જોઈએ` };
        tot[f.m.id] = (tot[f.m.id] || 0) + qty;
        if (tot[f.m.id] > f.m.available) return { error: `${matName(f.m)}: સ્ટોકમાં ફક્ત ${f.m.available} પીસ છે` };
        items.push({ material_id: f.m.id, qty }); show.push([matName(f.m), qty + ' pcs (stock ' + f.m.available + ')']);
      }
      const date = isDate(a.date) ? a.date : todayIN();
      return { type: 'issue', title: 'મટીરીયલ Issue', data: { p_date: date, p_member_id: mm.x.id, p_design_no: a.design_no ? UP(a.design_no) : null, p_remarks: a.remarks || null, p_items: items },
        show: [['Date', date.split('-').reverse().join('-')], ['Team Member', mm.x.name], ['Design No', a.design_no ? UP(a.design_no) : '—'], ...show] };
    },
  },
  propose_return: {
    description: 'Prepare a material return for one pending issue line of a team member. close=true (default) closes the issue: the rest is counted as used in the product. Does not save; the user confirms in the app.',
    parameters: { type: 'object', properties: {
      member: { type: 'string' }, material: { type: 'string' }, issue_no: { type: 'string' },
      return_qty: { type: 'integer', description: 'pieces coming back, can be 0' }, close: { type: 'boolean', description: 'default true' },
      date: { type: 'string' }, remarks: { type: 'string' } }, required: ['member', 'return_qty'] },
    run: async (t, a) => {
      const mm = await findMember(t, a.member); if (mm.error) return mm;
      let lines = await db(t, `v_issue_items?select=issue_item_id,issue_no,issue_date,material_name,size_mm,issued,returned,used,pending,design_no&member_id=eq.${mm.x.id}&pending=gt.0&order=issue_date`);
      if (a.material) lines = lines.filter(l => matches(`${l.material_name} ${l.size_mm} mm ${l.size_mm}mm`, a.material));
      if (a.issue_no) lines = lines.filter(l => norm(l.issue_no).includes(norm(a.issue_no)));
      if (!lines.length) return { error: `${mm.x.name} પાસે આ મટીરીયલનું કોઈ બાકી Issue નથી` };
      if (lines.length > 1) return { error: 'એકથી વધુ બાકી Issue છે, કયું?', options: lines.map(l => `${l.issue_no} · ${l.material_name} ${SZ(l.size_mm)} MM · બાકી ${l.pending}`) };
      const l = lines[0], rq = Math.max(0, Math.trunc(a.return_qty || 0)), close = a.close !== false;
      if (rq > l.pending) return { error: `${l.issue_no}: ફક્ત ${l.pending} પીસ બાકી છે, ${rq} પાછા ન આવી શકે` };
      const used = close ? l.pending - rq : 0, date = isDate(a.date) ? a.date : todayIN();
      return { type: 'return', title: 'મટીરીયલ Return', data: { p_date: date, p_issue_item_id: l.issue_item_id, p_return_qty: rq, p_close: close, p_design_no: null, p_remarks: a.remarks || null },
        show: [['Date', date.split('-').reverse().join('-')], ['Team Member', mm.x.name], ['Issue', l.issue_no], ['Material', `${l.material_name} ${SZ(l.size_mm)} MM`], ['Design', l.design_no || '—'],
          ['આપ્યું / બાકી', `${l.issued} / ${l.pending}`], ['પાછું આવ્યું', rq + ' pcs'], ['Issue પૂરો', close ? 'હા' : 'ના'], ['પ્રોડક્ટમાં વપરાયું', close ? used + ' pcs' : '—']] };
    },
  },
};

const tools = Object.entries({ ...TOOLS, ...PROPOSE }).map(([name, t]) => ({ type: 'function', function: { name, description: t.description, parameters: t.parameters } }));

function systemPrompt() {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  return `You are the AI assistant inside "Jalaram Imitation Jewellery – Material Management" software. Today is ${today} (India).
Answer questions about materials, stock, team members, issues, returns, consumption, designs and purchases by calling the tools; never guess numbers.
Rules:
- Reply in the user's language: Gujarati if they write Gujarati (or Gujarati in English letters), Hindi for Hindi, otherwise English.
- Be short and clear. Use Indian number format and ₹ for money. Use small lists or tables when helpful.
- Stock % colours: 0–25 RED, 25–50 ORANGE, 50–75 YELLOW, 75–100 GREEN.
- Pending with member = issued − used − returned. Available stock = opening + purchase − issued + returned − other out.
- Material Return can close an issue line: returned pieces go back to stock and the rest is counted as used in the product (auto consumption).
- You can PREPARE these entries with the propose_* tools: add material, edit material, stock-in (purchase), material issue, material return. They never save by themselves: the app shows each one as a confirmation card and the user taps "✅ હા, સેવ કરો". After a successful propose_* call, say in one short line that the entry is ready below for checking and saving; do not claim it is saved.
- Ask for missing required details (e.g. party name for stock-in, quantity) instead of guessing. If a tool returns options, ask which one.
- You cannot delete anything and cannot do Material Out-Stock, Team Members or Vendors changes; for those tell the user which menu page to use.
- If a name is ambiguous, list the options and ask.
- Only talk about this business software and its data.`;
}

async function openai(messages) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.OPENAI_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: MODEL, messages, tools, temperature: 0.2, max_tokens: 900 }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `OpenAI error ${res.status}`);
  return data.choices[0].message;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!process.env.OPENAI_KEY) return res.status(500).json({ error: 'OPENAI_KEY is not set in Vercel' });
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Please sign in' });
  try {
    if (!(await isApproved(token))) return res.status(403).json({ error: 'Your account is not approved' });
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const history = (Array.isArray(body.messages) ? body.messages : [])
      .filter(m => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .slice(-12).map(m => ({ role: m.role, content: m.content.slice(0, 2000) }));
    if (!history.length) return res.status(400).json({ error: 'Empty message' });

    const messages = [{ role: 'system', content: systemPrompt() }, ...history];
    const actions = [];
    for (let round = 0; round < 6; round++) {
      const msg = await openai(messages);
      if (!msg.tool_calls || !msg.tool_calls.length) return res.status(200).json({ reply: msg.content || '', actions });
      messages.push(msg);
      for (const call of msg.tool_calls) {
        let out;
        try {
          const name = call.function.name, args = JSON.parse(call.function.arguments || '{}');
          if (PROPOSE[name]) {
            const p = await PROPOSE[name].run(token, args);
            if (p.error || actions.length >= 10) out = p.error ? p : { error: 'એક વખતે વધુમાં વધુ 10 એન્ટ્રી' };
            else { actions.push(p); out = { ready_for_user_confirmation: true, summary: p.show }; }
          } else {
            const tool = TOOLS[name];
            out = tool ? await tool.run(token, args) : { error: 'Unknown tool' };
          }
        } catch (e) { out = { error: e.message }; }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(out).slice(0, 60000) });
      }
    }
    return res.status(200).json({ reply: actions.length ? 'નીચે એન્ટ્રી ચકાસીને સેવ કરો.' : 'Sorry, I could not finish that. Please ask in a simpler way.', actions });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: e.message });
  }
};
