// Bridge-facing endpoints (see vercel.json rewrites). Auth: x-bridge-key header.
import { redis, bridgeOk, ID } from '../lib/core.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!bridgeOk(req)) return res.status(401).json({ error: 'Bad key' });
  const b = req.body || {}, type = req.query.type, now = Date.now();
  const z = b.zone_id, n = b.node_id;
  if (!ID.test(z || '') || !ID.test(n || '')) return res.status(400).json({ error: 'Bad zone_id or node_id' });
  const reg = [['SADD', 'zones', z], ['SADD', `znodes:${z}`, n]];
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : '');
  try {
    if (type === 'alert') {
      if (!Number.isInteger(b.seq) || !(b.confidence >= 0 && b.confidence <= 1)) return res.status(400).json({ error: 'Bad seq or confidence' });
      const [fresh] = await redis(['SET', `dd:${n}:${b.seq}`, '1', 'NX', 'EX', '86400']); // dedupe QoS 1 redeliveries
      if (fresh) {
        const a = { id: `${now}-${n}-${b.seq}`, zone_id: z, node_id: n, seq: b.seq, confidence: b.confidence, label: String(b.label || 'gunshot').slice(0, 32), device_ts: b.device_ts || null, received_at: now };
        await redis(['LPUSH', 'alerts', JSON.stringify(a)], ['LTRIM', 'alerts', '0', '999'], ...reg, ['HSET', `node:${n}`, 'zone_id', z, 'last_seen', now, 'status', 'online']);
      }
      return res.json({ ok: true, duplicate: !fresh });
    }
    if (type === 'telemetry') {
      await redis(...reg, ['HSET', `node:${n}`, 'zone_id', z, 'last_seen', now, 'status', 'online', 'battery_pct', num(b.battery_pct), 'rssi_dbm', num(b.rssi_dbm), 'uptime_sec', num(b.uptime_sec)]);
      return res.json({ ok: true });
    }
    if (type === 'status') {
      if (b.status !== 'online' && b.status !== 'offline') return res.status(400).json({ error: 'status must be online or offline' });
      await redis(...reg, ['HSET', `node:${n}`, 'zone_id', z, 'last_seen', now, 'status', b.status]);
      return res.json({ ok: true });
    }
    if (type === 'configack') {
      if (!Number.isInteger(b.cfg_version) || !['applied', 'rejected'].includes(b.result)) return res.status(400).json({ error: 'Bad cfg_version or result' });
      await redis(...reg, ['HSET', `cfgack:${z}`, n, JSON.stringify({ v: b.cfg_version, result: b.result, reason: String(b.reason || '').slice(0, 200), at: now })], ['HSET', `node:${n}`, 'zone_id', z, 'last_seen', now, 'status', 'online', 'cfg_version', b.cfg_version]);
      return res.json({ ok: true });
    }
    res.status(400).json({ error: 'Unknown type' });
  } catch { res.status(500).json({ error: 'Server error' }); }
}
