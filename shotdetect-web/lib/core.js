import crypto from 'node:crypto';

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

// Run Redis commands in one round trip: redis(['SET','a','1'], ['GET','a']) -> [ 'OK', '1' ]
export async function redis(...cmds) {
  const r = await fetch(`${URL_}/pipeline`, { method: 'POST', headers: { Authorization: `Bearer ${TOK}` }, body: JSON.stringify(cmds) });
  if (!r.ok) throw new Error('store error ' + r.status);
  return (await r.json()).map((x) => { if (x.error) throw new Error(x.error); return x.result; });
}
export const obj = (a) => { const o = {}; for (let i = 0; i < (a || []).length; i += 2) o[a[i]] = a[i + 1]; return o; };

export const eq = (a, b) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };
export const bridgeOk = (req) => !!process.env.BRIDGE_API_KEY && eq(req.headers['x-bridge-key'], process.env.BRIDGE_API_KEY);

const sign = (v) => crypto.createHmac('sha256', process.env.SESSION_SECRET).update(v).digest('hex');
export const makeSession = (role) => { const v = `${role}.${Date.now() + 12 * 3600e3}`; return `${v}.${sign(v)}`; };
const RANK = { operator: 1, admin: 2 };
export function getRole(req) {
  const m = /(?:^|; )sid=([^;]+)/.exec(req.headers.cookie || '');
  if (!m || !process.env.SESSION_SECRET) return null;
  const [role, exp, sig] = m[1].split('.');
  if (!RANK[role] || !eq(sig, sign(`${role}.${exp}`)) || Date.now() > +exp) return null;
  return role;
}
export function need(req, res, role) {
  const r = getRole(req);
  if (r && RANK[r] >= RANK[role]) return true;
  res.status(r ? 403 : 401).json({ error: r ? 'Not allowed for your role' : 'Login required' });
  return false;
}

export const HEARTBEAT_MS = 5 * 60 * 1000; // node counts as offline after 5 min of silence
export const DEFAULTS = { enabled: true, alertThreshold: 0.85, warningThreshold: 0.65, cooldownSec: 5, minNodesToConfirm: 1, telemetryIntervalSec: 60 };
export const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function validate(c) {
  const n = (v, lo, hi, int) => typeof v === 'number' && v >= lo && v <= hi && (!int || Number.isInteger(v));
  if (typeof c.enabled !== 'boolean') return 'enabled must be true or false';
  if (!n(c.alertThreshold, 0.5, 0.99)) return 'Alert threshold must be 0.50 to 0.99';
  if (!n(c.warningThreshold, 0.3, 0.95) || c.warningThreshold >= c.alertThreshold) return 'Warning threshold must be 0.30 to 0.95 and below the alert threshold';
  if (!n(c.cooldownSec, 1, 60, 1)) return 'Cooldown must be 1 to 60 seconds';
  if (!n(c.minNodesToConfirm, 1, 20, 1)) return 'Nodes to confirm must be 1 to 20';
  if (!n(c.telemetryIntervalSec, 10, 300, 1)) return 'Telemetry interval must be 10 to 300 seconds';
  return null;
}
