// POST (admin): save a zone config or retry apply.  POST ?type=pending (bridge key): configs nodes have not confirmed.
import { redis, bridgeOk, need, validate, DEFAULTS, ID, obj } from '../lib/core.js';

const FIELDS = ['enabled', 'alertThreshold', 'warningThreshold', 'cooldownSec', 'minNodesToConfirm', 'telemetryIntervalSec'];

export default async function handler(req, res) {
  try {
    if (req.query.type === 'pending') {
      if (!bridgeOk(req)) return res.status(401).json({ error: 'Bad key' });
      const [zids] = await redis(['SMEMBERS', 'zones']);
      if (!zids.length) return res.json({ revisions: [] });
      const per = await redis(...zids.flatMap((z) => [['GET', `cfg:${z}`], ['SMEMBERS', `znodes:${z}`], ['HGETALL', `cfgack:${z}`]]));
      const revisions = [];
      zids.forEach((z, i) => {
        if (!per[i * 3]) return;
        const c = JSON.parse(per[i * 3]), nodes = per[i * 3 + 1], ack = obj(per[i * 3 + 2]);
        const done = nodes.length > 0 && nodes.every((n) => { try { const a = JSON.parse(ack[n]); return a.v === c.version && a.result === 'applied'; } catch { return false; } });
        if (!done) revisions.push({ zone_id: z, version: c.version, retry_count: c.retry || 0, config: c });
      });
      return res.json({ revisions });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
    if (!need(req, res, 'admin')) return;
    const b = req.body || {}, z = b.zone_id;
    if (!ID.test(z || '')) return res.status(400).json({ error: 'Zone id: letters, digits, - and _ only (max 64)' });
    const [cur, count] = await redis(['GET', `cfg:${z}`], ['SCARD', `znodes:${z}`]);
    const old = { ...DEFAULTS, version: 0, retry: 0, ...JSON.parse(cur || '{}') };
    let next;
    if (b.retry) next = { ...old, retry: old.retry + 1 };
    else {
      const c = Object.fromEntries(FIELDS.map((f) => [f, b.config?.[f]]));
      const err = validate(c) || (count > 0 && c.minNodesToConfirm > count ? `Nodes to confirm (${c.minNodesToConfirm}) exceeds the ${count} node(s) in this zone` : null);
      if (err) return res.status(400).json({ error: err });
      next = { ...c, version: old.version + 1, retry: 0 };
    }
    await redis(['SADD', 'zones', z], ['SET', `cfg:${z}`, JSON.stringify(next)], ['LPUSH', 'audit', JSON.stringify({ at: Date.now(), zone: z, action: b.retry ? 'retry' : 'config', from: old, to: next })], ['LTRIM', 'audit', '0', '499']);
    res.json({ ok: true, version: next.version });
  } catch { res.status(500).json({ error: 'Server error' }); }
}
