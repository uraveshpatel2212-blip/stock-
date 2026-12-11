// Business advisor – Vercel serverless function.
// The app finds the alerts from the database itself; this function only asks OpenAI to write short
// advice for them and the day's tips. It never writes to the database. OPENAI_KEY stays on the server.

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://jzuqtatmamxwzbagblcn.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_ty439rYLLmUpks7VyqAEEw_LcVj766l';
const MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini';

async function isApproved(token) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_app_user`, {
    method: 'POST', body: '{}',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  return res.ok && (await res.json()) === true;
}
const clip = (v, n) => String(v ?? '').slice(0, n);

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!process.env.OPENAI_KEY) return res.status(500).json({ error: 'OPENAI_KEY is not set in Vercel' });
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Please sign in' });
  try {
    if (!(await isApproved(token))) return res.status(403).json({ error: 'Your account is not approved' });
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const alerts = (Array.isArray(b.alerts) ? b.alerts : []).slice(0, 25)
      .map(a => ({ key: clip(a.key, 80), type: clip(a.cat, 30), title: clip(a.title, 160), detail: clip(a.detail, 300) }));
    const stats = JSON.parse(clip(JSON.stringify(b.stats || {}), 4000) || '{}');
    const nTips = Number(b.tips_per_day) === 0 ? 0 : Math.min(10, Math.max(3, Number(b.tips_per_day) || 5)); // 0 = tips switched off
    const past = (Array.isArray(b.past_tips) ? b.past_tips : []).slice(0, 60).map(t => clip(t, 100));
    const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

    const system = `You are a practical business consultant for "Jalaram Imitation Jewellery" (Surat, India), a small imitation-jewellery maker.
Their software tracks raw material (balls, chain, crystal, pendants etc.): purchases (stock in), stock, material issued to karigars (team members) for designs, material returned, and material used in products.
Sales and profit are kept in another system and are NOT available here, so do not advise on sales or pricing of finished goods.
Write in simple Gujarati (Gujarati script), short and practical, like an experienced owner advising another owner. Use ₹ and Indian number format. No English jargon unless it is a menu name of the software.
Menu pages in the software: Dashboard, Material Master, Vendors, WhatsApp Order, Material In-Stock, Material Out-Stock, Material History, Team Members, Material Issue, Material Return, Member Account, Material Used Ledger, Design-wise Usage, Reports & Export, Business Advisor, and the AI chat (bottom right) which can answer questions and prepare entries (add material, edit material, stock-in, issue, return) that the user confirms.
Today is ${today}.
Return ONLY JSON: {"summary": string (2-3 sentences: the most important thing to do today), "advice": {"<alert key>": string (1-2 sentences: what to do about that alert)}, "tips": [{"title": string (max 8 words), "text": string (2-3 sentences)}] }.
Give advice only for the alert keys provided. ${nTips ? `Give exactly ${nTips} tips.` : 'Return "tips": [] (tips are switched off).'} Tips must be based on the given data and alerts where possible: better use of this software and its AI, saving money on stock, controlling karigar material, cleaner data, faster daily work, simple growth ideas for a jewellery workshop. Do not repeat these earlier tips: ${JSON.stringify(past)}. Never invent numbers that are not in the data.`;
    const user = JSON.stringify({ stats, alerts });

    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.OPENAI_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODEL, temperature: 0.5, max_tokens: 2200, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data?.error?.message || `OpenAI error ${r.status}`);
    let out = {};
    try { out = JSON.parse(data.choices[0].message.content || '{}'); } catch (e) { out = {}; }
    const keys = new Set(alerts.map(a => a.key));
    const advice = {};
    Object.entries(out.advice || {}).forEach(([k, v]) => { if (keys.has(k)) advice[k] = clip(v, 400); });
    const tips = (Array.isArray(out.tips) ? out.tips : []).slice(0, nTips).map(t => ({ title: clip(t.title, 80), text: clip(t.text, 500) }));
    return res.status(200).json({ summary: clip(out.summary, 600), advice, tips });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: e.message });
  }
};
