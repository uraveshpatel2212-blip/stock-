// Jalaram AI assistant – Vercel serverless function.
// The OpenAI key stays on the server (env OPENAI_KEY). Data is read with the signed-in user's
// Supabase token, so database security (RLS) applies. The assistant is read-only.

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
        .map(r => ({ material: r.name, size_mm: Number(r.size_mm), available: r.available, with_team: r.with_team,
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
        m.materials.push({ material: r.material_name, size_mm: Number(r.size_mm), issued: r.issued, used: r.used, returned: r.returned, pending: r.pending });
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
        const l = d.lines[k] ||= { material: r.material_name, size_mm: Number(r.size_mm), member: r.member_name, branch: r.branch, pieces: 0, cost_rs: 0 };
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
        .map(p => ({ txn_no: p.txn_no, date: p.purchase_date, party: p.party_name, bill: p.bill_no, material: p.materials?.name, size_mm: Number(p.materials?.size_mm), pieces: p.qty, rate: Number(p.rate), amount_rs: r2(p.qty * p.rate) }))
        .filter(p => matches(p.party, a.party) && matches(`${p.material} ${p.size_mm} mm`, a.material));
      return { count: rows.length, total_pieces: rows.reduce((s, r) => s + r.pieces, 0), total_amount_rs: r2(rows.reduce((s, r) => s + r.amount_rs, 0)), purchases: rows.slice(0, MAX_ROWS) };
    },
  },
  get_chain: {
    description: 'Chain (stock in rolls): chains, roll lots, cutting jobs with wastage %, cut pieces by inch size with cost, supplier report (real meters per roll) and worker wastage report.',
    parameters: { type: 'object', properties: { chain: { type: 'string', description: 'chain name; empty = all' } } },
    run: async (t, a) => {
      const f = r => matches(`${r.chain_name || r.name || ''} ${r.chain_mm ?? r.size_mm ?? ''} mm`, a.chain);
      const [chains, lots, jobs, pieces, sup, wk] = await Promise.all([
        db(t, 'v_chain_stock?select=name,size_mm,rolls_available,max_rolls,stock_pct,meters_available,avg_actual_m_per_roll,rolls_in_cutting,avg_wastage_pct,wastage_limit_pct,cost_per_good_m,pieces_available,pieces_value,total_value'),
        db(t, 'v_chain_lots?select=lot_no,lot_date,chain_name,chain_mm,supplier,rolls,rolls_available,rate_per_roll,amount,bill_meters_per_roll,actual_m_per_roll,supplier_short_pct&order=lot_date.desc'),
        db(t, 'v_cutting_jobs?select=job_no,send_date,chain_name,chain_mm,worker_name,rolls,labour_amount,expected_m,good_m,scrap_m,missing_m,wastage_pct,over_limit,cost_per_good_m&order=send_date.desc'),
        db(t, 'v_chain_piece_stock?select=chain_name,chain_mm,size_inch,available,max_capacity,stock_pct,piece_cost,stock_value&order=chain_name,size_inch'),
        db(t, 'v_chain_supplier_report?select=*'), db(t, 'v_chain_worker_report?select=*'),
      ]);
      return { chains: chains.filter(f), lots: lots.filter(f).slice(0, 100), cutting_jobs: jobs.filter(f).slice(0, 100), pieces: pieces.filter(f).slice(0, MAX_ROWS), supplier_report: sup.filter(f), worker_report: wk };
    },
  },
  get_material_history: {
    description: 'Full ledger of ONE material: purchase, issue, consumption, return, stock-out with running company balance.',
    parameters: { type: 'object', properties: { material: { type: 'string', description: 'material name and size, e.g. "plain paro 2mm"' } }, required: ['material'] },
    run: async (t, a) => {
      const mats = (await db(t, 'materials?select=id,name,size_mm')).filter(m => matches(`${m.name} ${m.size_mm} mm`, a.material));
      if (!mats.length) return { error: 'No material matches that name' };
      if (mats.length > 1) return { note: 'More than one material matches; ask which one', options: mats.map(m => `${m.name} ${Number(m.size_mm)} MM`) };
      const rows = await db(t, `v_stock_ledger?select=txn_date,txn_no,txn_type,party,member,design_no,qty_in,qty_out,qty_used,balance,created_by&material_id=eq.${mats[0].id}&order=txn_date,created_at`);
      return { material: `${mats[0].name} ${Number(mats[0].size_mm)} MM`, entries: rows.slice(-MAX_ROWS) };
    },
  },
};

const tools = Object.entries(TOOLS).map(([name, t]) => ({ type: 'function', function: { name, description: t.description, parameters: t.parameters } }));

function systemPrompt() {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  return `You are the AI assistant inside "Jalaram Imitation Jewellery – Material Management" software. Today is ${today} (India).
Answer questions about materials, stock, team members, issues, returns, consumption, designs and purchases by calling the tools; never guess numbers.
Rules:
- Reply in the user's language: Gujarati if they write Gujarati (or Gujarati in English letters), Hindi for Hindi, otherwise English.
- Be short and clear. Use Indian number format and ₹ for money. Use small lists or tables when helpful.
- Stock % colours: 0–25 RED, 25–50 ORANGE, 50–75 YELLOW, 75–100 GREEN.
- Pending with member = issued − used − returned. Available stock = opening + purchase − issued + returned − other out.
- Chain is stocked in rolls (lots). Cutting labour is per roll. Wastage % = (expected meters − good piece meters) ÷ expected; 1 inch = 0.0254 m.
- You are read-only. You cannot add, edit or delete entries. If asked, explain which page in the menu to use (Material Master, Material In-Stock, Material Out-Stock, Team Members, Material Issue, Material Return, Consumption Entry, Member Account, Design-wise Usage, Reports & Export, Material History).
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
    for (let round = 0; round < 5; round++) {
      const msg = await openai(messages);
      if (!msg.tool_calls || !msg.tool_calls.length) return res.status(200).json({ reply: msg.content || '' });
      messages.push(msg);
      for (const call of msg.tool_calls) {
        let out;
        try {
          const tool = TOOLS[call.function.name];
          out = tool ? await tool.run(token, JSON.parse(call.function.arguments || '{}')) : { error: 'Unknown tool' };
        } catch (e) { out = { error: e.message }; }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(out).slice(0, 60000) });
      }
    }
    return res.status(200).json({ reply: 'Sorry, I could not finish that. Please ask in a simpler way.' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: e.message });
  }
};
