import { redis, need, getRole } from '../lib/core.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!need(req, res, 'operator')) return;
  const { ids, state } = req.body || {};
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every((i) => typeof i === 'string' && i.length < 120) || !['acknowledged', 'cleared'].includes(state))
    return res.status(400).json({ error: 'Bad request' });
  const v = JSON.stringify({ state, by: getRole(req), at: Date.now() });
  try { await redis(['HSET', 'astate', ...ids.flatMap((i) => [i, v])]); res.json({ ok: true }); }
  catch { res.status(500).json({ error: 'Server error' }); }
}
