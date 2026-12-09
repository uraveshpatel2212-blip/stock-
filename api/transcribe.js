// Voice → text for browsers without built-in speech recognition. Uses OpenAI (key stays on server).
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://jzuqtatmamxwzbagblcn.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_ty439rYLLmUpks7VyqAEEw_LcVj766l';
const MODEL = process.env.OPENAI_TRANSCRIBE_MODEL || 'whisper-1';

async function isApproved(token) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_app_user`, {
    method: 'POST', body: '{}',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  return res.ok && (await res.json()) === true;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!process.env.OPENAI_KEY) return res.status(500).json({ error: 'OPENAI_KEY is not set in Vercel' });
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ error: 'Please sign in' });
  try {
    if (!(await isApproved(token))) return res.status(403).json({ error: 'Your account is not approved' });
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (!body.audio) return res.status(400).json({ error: 'No audio' });
    const buf = Buffer.from(body.audio, 'base64');
    if (buf.length > 4 * 1024 * 1024) return res.status(413).json({ error: 'Recording too long' });
    const mime = String(body.mime || 'audio/webm').split(';')[0];
    const ext = mime.includes('mp4') ? 'mp4' : mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : 'webm';
    const form = new FormData();
    form.append('file', new Blob([buf], { type: mime }), `voice.${ext}`);
    form.append('model', MODEL);
    if (/^(gu|en|hi)$/.test(body.lang || '')) form.append('language', body.lang);
    const r = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_KEY}` }, body: form,
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j?.error?.message || `OpenAI error ${r.status}`);
    return res.status(200).json({ text: j.text || '' });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: e.message });
  }
};
