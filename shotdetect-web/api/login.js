import { redis, eq, makeSession, getRole } from '../lib/core.js';

export default async function handler(req, res) {
  if (req.method === 'GET') return res.json({ role: getRole(req) });
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const b = req.body || {};
  if (b.logout) { res.setHeader('Set-Cookie', 'sid=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0'); return res.json({ ok: true }); }
  try {
    const ip = String(req.headers['x-forwarded-for'] || 'x').split(',')[0].trim();
    const [tries] = await redis(['INCR', `rl:${ip}`], ['EXPIRE', `rl:${ip}`, '60']);
    if (tries > 8) return res.status(429).json({ error: 'Too many attempts. Wait a minute and try again.' });
    const pw = String(b.password || '');
    const { ADMIN_PASSWORD: A, OPERATOR_PASSWORD: O } = process.env;
    const role = A && eq(pw, A) ? 'admin' : O && eq(pw, O) ? 'operator' : null;
    if (!role) return res.status(401).json({ error: 'Wrong password' });
    res.setHeader('Set-Cookie', `sid=${makeSession(role)}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=43200`);
    res.json({ role });
  } catch { res.status(500).json({ error: 'Server error' }); }
}
