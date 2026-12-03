// Everything the dashboard needs in one call. Zone status is derived here, at read time,
// so no scheduled job is needed to mark stale nodes offline.
import { redis, getRole, obj, DEFAULTS, HEARTBEAT_MS } from '../lib/core.js';

export default async function handler(req, res) {
  const role = getRole(req);
  if (!role) return res.status(401).json({ error: 'Login required' });
  try {
    const [zids, raw, astRaw] = await redis(['SMEMBERS', 'zones'], ['LRANGE', 'alerts', '0', '299'], ['HGETALL', 'astate']);
    zids.sort();
    const per = zids.length ? await redis(...zids.flatMap((z) => [['SMEMBERS', `znodes:${z}`], ['GET', `cfg:${z}`], ['HGETALL', `cfgack:${z}`]])) : [];
    const nids = [...new Set(zids.flatMap((z, i) => per[i * 3]))];
    const nh = nids.length ? await redis(...nids.map((n) => ['HGETALL', `node:${n}`])) : [];
    const N = {}; nids.forEach((n, i) => (N[n] = obj(nh[i])));

    const now = Date.now(), ast = obj(astRaw);
    const alerts = raw.map((s) => { const a = JSON.parse(s), o = ast[a.id] ? JSON.parse(ast[a.id]) : null; return { ...a, state: o?.state || 'new', by: o?.by, at: o?.at }; });
    const num = (v) => (v === '' || v == null ? null : +v);

    const zones = zids.map((z, i) => {
      const cfg = { ...DEFAULTS, version: 0, retry: 0, ...JSON.parse(per[i * 3 + 1] || '{}') }, ack = obj(per[i * 3 + 2]);
      const nodes = per[i * 3].sort().map((id) => {
        const h = N[id] || {}, seen = +h.last_seen || 0, a = ack[id] ? JSON.parse(ack[id]) : null;
        return { id, status: h.status === 'offline' || now - seen > HEARTBEAT_MS ? 'offline' : 'online', last_seen: seen || null, battery: num(h.battery_pct), rssi: num(h.rssi_dbm), uptime: num(h.uptime_sec), cfg_version: num(h.cfg_version), apply: a && a.v === cfg.version ? (a.result === 'applied' ? 'acked' : 'rejected') : 'pending', reason: a?.reason || '' };
      });
      const live = nodes.filter((n) => n.status === 'online');
      const mine = alerts.filter((a) => a.zone_id === z), un = mine.filter((a) => a.state === 'new');
      const hi = new Set(un.filter((a) => a.confidence >= cfg.alertThreshold).map((a) => a.node_id));
      let status = 'normal';
      if (nodes.length && !live.length) status = 'offline';
      else if (cfg.enabled && hi.size > 0 && hi.size >= cfg.minNodesToConfirm) status = 'alert';
      else if (un.some((a) => a.confidence >= cfg.warningThreshold) || live.length < nodes.length || nodes.some((n) => n.battery != null && n.battery < 20)) status = 'warning';
      const synced = nodes.filter((n) => n.apply === 'acked').length;
      const apply = cfg.version === 0 ? 'default' : synced === nodes.length ? 'applied' : nodes.some((n) => n.apply === 'rejected') ? 'failed' : synced > 0 ? 'partial' : 'pending';
      return { id: z, status, cfg, nodes, synced, apply, lastEvent: mine.length ? Math.max(...mine.map((a) => a.received_at)) : null };
    });
    res.json({ now, role, zones, alerts });
  } catch { res.status(500).json({ error: 'Could not read from the data store' }); }
}
