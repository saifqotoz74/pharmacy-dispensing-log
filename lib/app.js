'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const SCHEMA = require('./schema');
const pbkdf2 = promisify(crypto.pbkdf2);

const ITER = 120000;
const SESSION_HOURS = 12;
const ROLES = ['admin', 'staff', 'viewer'];

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (m) => new HttpError(400, m);

// ---------- helpers ----------
const nowIso = () => new Date().toISOString();
function b64u(buf) { return Buffer.from(buf).toString('base64url'); }

async function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  const h = await pbkdf2(pw, salt, ITER, 32, 'sha256');
  return ['pbkdf2', ITER, salt.toString('base64'), h.toString('base64')].join('$');
}
async function checkPw(pw, stored) {
  const [kind, it, salt, hash] = String(stored).split('$');
  if (kind !== 'pbkdf2') return false;
  const h = await pbkdf2(pw, Buffer.from(salt, 'base64'), Number(it), 32, 'sha256');
  const a = Buffer.from(hash, 'base64');
  return a.length === h.length && crypto.timingSafeEqual(a, h);
}
function sign(secret, payload) {
  const body = b64u(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return body + '.' + mac;
}
function verify(secret, token) {
  if (typeof token !== 'string') return null;
  const [body, mac] = token.split('.');
  if (!body || !mac) return null;
  const want = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(mac), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!p.exp || p.exp < Date.now()) return null;
    return p;
  } catch { return null; }
}

function str(v, name, { max = 200, required = false } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string') throw bad(name + ' must be text');
  v = v.trim();
  if (required && !v) throw bad(name + ' is required');
  if (v.length > max) throw bad(name + ' is too long');
  return v;
}
function int(v, name, { min = 0, max = 1e9, required = true } = {}) {
  if (v === undefined || v === null || v === '') { if (required) throw bad(name + ' is required'); return null; }
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(name + ' is invalid');
  return n;
}
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
function date(v, name, required = true) {
  if (!v && !required) return '';
  if (typeof v !== 'string' || !DATE_RE.test(v) || isNaN(Date.parse(v + 'T00:00:00Z'))) throw bad(name + ' must be YYYY-MM-DD');
  return v;
}
function addMinutes(local, minutes) {
  const d = new Date(local + ':00Z');
  d.setUTCMinutes(d.getUTCMinutes() + minutes);
  return d.toISOString().slice(0, 16);
}
function csvCell(v) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // block spreadsheet formula injection
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(cols, rows) {
  return '\ufeff' + [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n') + '\r\n';
}
const money = (c) => (c / 100).toFixed(2);

function need(user, roles) {
  if (!user) throw new HttpError(401, 'Sign in required');
  if (!roles.includes(user.role)) throw new HttpError(403, 'Your role cannot do this');
}

// ---------- app ----------
function createApp(db, { secret }) {
  if (!secret || secret.length < 16) throw new Error('SESSION_SECRET must be at least 16 characters');
  let ready = null;
  const init = () => (ready ||= (async () => { for (const s of SCHEMA) await db.query(s); })().catch((e) => { ready = null; throw e; }));

  async function audit(user, action, entity, entityId, detail = '') {
    try { await db.query('INSERT INTO audit(ts,user_id,action,entity,entity_id,detail) VALUES (?,?,?,?,?,?)', [nowIso(), user ? user.id : null, action, entity, entityId, detail]); } catch { /* audit must not break the request */ }
  }
  const one = async (sql, args) => (await db.query(sql, args)).rows[0] || null;

  async function authenticate(headers) {
    const h = headers.authorization || headers.Authorization || '';
    const m = /^Bearer (.+)$/.exec(h);
    if (!m) return null;
    const p = verify(secret, m[1]);
    if (!p) return null;
    const u = await one('SELECT id, username, name, role, active FROM users WHERE id = ?', [p.uid]);
    if (!u || !u.active) return null;
    return u;
  }
  const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role, active: !!u.active });
  const sessionFor = (u) => ({ token: sign(secret, { uid: u.id, exp: Date.now() + SESSION_HOURS * 3600e3 }), user: publicUser(u) });

  function validatePassword(pw) {
    if (typeof pw !== 'string' || pw.length < 8) throw bad('Password must be at least 8 characters');
    if (pw.length > 200) throw bad('Password is too long');
  }
  function validateUsername(u) {
    u = str(u, 'username', { required: true, max: 40 }).toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(u)) throw bad('Username: 3 to 40 letters, numbers, dot, dash or underscore');
    return u;
  }

  const routes = [];
  const route = (method, pattern, roles, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), roles, fn });

  // ----- public -----
  route('GET', '/health', null, async () => ({ ok: true }));
  route('GET', '/setup-status', null, async () => {
    const r = await one('SELECT COUNT(*) AS n FROM users');
    return { needs_setup: r.n === 0 };
  });
  route('POST', '/setup', null, async ({ body }) => {
    const name = str(body.name, 'name', { required: true, max: 80 });
    const username = validateUsername(body.username);
    validatePassword(body.password);
    const pw = await hashPw(body.password);
    const r = await db.query(
      "INSERT INTO users(username,name,role,pw,active,created_at) SELECT ?,?,'admin',?,1,? WHERE NOT EXISTS (SELECT 1 FROM users)",
      [username, name, pw, nowIso()]);
    if (!r.changes) throw new HttpError(409, 'Setup is already done');
    const u = await one('SELECT * FROM users WHERE username = ?', [username]);
    await audit(u, 'setup', 'user', u.id);
    return sessionFor(u);
  });
  route('POST', '/login', null, async ({ body }) => {
    const username = str(body.username, 'username', { required: true, max: 40 }).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const att = await one('SELECT * FROM login_attempts WHERE username = ?', [username]);
    if (att && att.locked_until && att.locked_until > nowIso()) throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes.');
    const u = await one('SELECT * FROM users WHERE username = ?', [username]);
    // run the hash even for unknown users so timing does not reveal them
    const ok = u ? await checkPw(password, u.pw) : (await checkPw(password, 'pbkdf2$1000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='), false);
    if (!ok || !u.active) {
      const fails = (att ? att.fails : 0) + 1;
      const lock = fails >= 5 ? new Date(Date.now() + 10 * 60e3).toISOString() : '';
      await db.query('INSERT INTO login_attempts(username,fails,locked_until) VALUES (?,?,?) ON CONFLICT(username) DO UPDATE SET fails=excluded.fails, locked_until=excluded.locked_until', [username, lock ? 0 : fails, lock]);
      throw new HttpError(401, 'Wrong username or password');
    }
    await db.query('DELETE FROM login_attempts WHERE username = ?', [username]);
    await audit(u, 'login', 'user', u.id);
    return sessionFor(u);
  });

  // ----- any signed in user -----
  const ALL = ROLES;
  route('GET', '/me', ALL, async ({ user }) => publicUser(user));
  route('POST', '/password', ALL, async ({ user, body }) => {
    validatePassword(body.new_password);
    const u = await one('SELECT * FROM users WHERE id = ?', [user.id]);
    if (!(await checkPw(String(body.current_password || ''), u.pw))) throw new HttpError(403, 'Current password is wrong');
    await db.query('UPDATE users SET pw = ? WHERE id = ?', [await hashPw(body.new_password), user.id]);
    await audit(user, 'password_change', 'user', user.id);
    return { ok: true };
  });

  // ----- users (admin) -----
  route('GET', '/users', ['admin'], async () => ({ users: (await db.query('SELECT id, username, name, role, active, created_at FROM users ORDER BY name')).rows }));
  route('POST', '/users', ['admin'], async ({ user, body }) => {
    const username = validateUsername(body.username);
    const name = str(body.name, 'name', { required: true, max: 80 });
    if (!ROLES.includes(body.role)) throw bad('role is invalid');
    validatePassword(body.password);
    try {
      const r = await db.query('INSERT INTO users(username,name,role,pw,active,created_at) VALUES (?,?,?,?,1,?)', [username, name, body.role, await hashPw(body.password), nowIso()]);
      await audit(user, 'create', 'user', r.lastId, username + ' as ' + body.role);
      return { id: r.lastId };
    } catch (e) { if (e.unique) throw new HttpError(409, 'That username is taken'); throw e; }
  });
  route('PATCH', '/users/:id', ['admin'], async ({ user, params, body }) => {
    const id = int(params.id, 'id', { min: 1 });
    const target = await one('SELECT * FROM users WHERE id = ?', [id]);
    if (!target) throw new HttpError(404, 'User not found');
    const sets = [], args = [];
    if (body.name !== undefined) { sets.push('name = ?'); args.push(str(body.name, 'name', { required: true, max: 80 })); }
    if (body.role !== undefined) { if (!ROLES.includes(body.role)) throw bad('role is invalid'); sets.push('role = ?'); args.push(body.role); }
    if (body.active !== undefined) { sets.push('active = ?'); args.push(body.active ? 1 : 0); }
    if (body.password !== undefined) { validatePassword(body.password); sets.push('pw = ?'); args.push(await hashPw(body.password)); }
    if (!sets.length) throw bad('Nothing to change');
    // never lock the clinic out: keep at least one active admin
    const demotes = (body.role !== undefined && body.role !== 'admin') || body.active === false || body.active === 0;
    if (target.role === 'admin' && target.active && demotes) {
      const r = await one("SELECT COUNT(*) AS n FROM users WHERE role='admin' AND active=1 AND id <> ?", [id]);
      if (r.n === 0) throw new HttpError(409, 'There must be at least one active admin');
    }
    await db.query('UPDATE users SET ' + sets.join(', ') + ' WHERE id = ?', [...args, id]);
    await audit(user, 'update', 'user', id, Object.keys(body).filter((k) => k !== 'password').join(',') + (body.password ? ',password' : ''));
    return { ok: true };
  });


  // ----- dispensing register -----
  const WRITE = ['admin', 'staff'];
  const todayUtc = () => new Date().toISOString().slice(0, 10);
  const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
  const REPEAT_DAYS = 14;
  const D_SQL = `SELECT d.*, u.name AS dispensed_by_name, v.name AS verified_by_name FROM dispensings d LEFT JOIN users u ON u.id=d.dispensed_by LEFT JOIN users v ON v.id=d.verified_by`;
  route('GET', '/dispensings', ALL, async ({ query }) => {
    const where = [], args = [];
    if (query.status) { if (!['dispensed', 'verified', 'void'].includes(query.status)) throw bad('status is invalid'); where.push('d.status = ?'); args.push(query.status); }
    if (query.controlled) where.push('d.controlled = 1');
    if (query.from) { where.push('d.dispensed_on >= ?'); args.push(date(query.from, 'from')); }
    if (query.to) { where.push('d.dispensed_on <= ?'); args.push(date(query.to, 'to')); }
    const q = str(query.q || '', 'q', { max: 80 });
    if (q) { const like = '%' + q.replace(/[%_\\]/g, (c) => '\\' + c) + '%'; where.push("(d.rx_no LIKE ? ESCAPE '\\' OR d.patient_name LIKE ? ESCAPE '\\' OR d.medicine LIKE ? ESCAPE '\\' OR d.prescriber LIKE ? ESCAPE '\\')"); args.push(like, like, like, like); }
    const r = await db.query(D_SQL + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY d.id DESC LIMIT 300', args);
    return { dispensings: r.rows };
  });
  route('POST', '/dispensings', WRITE, async ({ user, body }) => {
    const f = {
      rx_no: str(body.rx_no, 'prescription number', { required: true, max: 40 }).toUpperCase(),
      patient_name: str(body.patient_name, 'patient name', { required: true, max: 100 }),
      patient_phone: str(body.patient_phone, 'patient phone', { max: 30 }).replace(/[\s-]/g, ''),
      prescriber: str(body.prescriber, 'prescriber', { required: true, max: 100 }),
      prescriber_license: str(body.prescriber_license, 'prescriber license', { max: 40 }),
      medicine: str(body.medicine, 'medicine', { required: true, max: 120 }),
      strength: str(body.strength, 'strength', { max: 40 }),
      qty: int(body.qty, 'quantity', { min: 1, max: 100000 }),
      controlled: body.controlled === true || body.controlled === 1 || body.controlled === '1' ? 1 : 0,
      dispensed_on: body.dispensed_on ? date(body.dispensed_on, 'date') : todayUtc(),
      override: str(body.override_reason, 'override reason', { max: 200 })
    };
    if (f.dispensed_on > todayUtc()) throw bad('Date cannot be in the future');
    if (f.dispensed_on < addDays(todayUtc(), -3)) throw bad('Entries can be back-dated by 3 days at most');
    if (f.controlled && !f.prescriber_license) throw bad('Controlled medicines need the prescriber license number');
    if (f.controlled) {
      const prior = await one("SELECT rx_no, dispensed_on FROM dispensings WHERE controlled = 1 AND status <> 'void' AND lower(patient_name) = lower(?) AND lower(medicine) = lower(?) AND dispensed_on >= ? ORDER BY id DESC LIMIT 1", [f.patient_name, f.medicine, addDays(f.dispensed_on, -REPEAT_DAYS)]);
      if (prior && !f.override) throw new HttpError(409, 'Same controlled medicine was dispensed to this patient on ' + prior.dispensed_on + ' (' + prior.rx_no + '). Give an override reason to continue.');
    } else f.override = '';
    try {
      const r = await db.query("INSERT INTO dispensings(rx_no,patient_name,patient_phone,prescriber,prescriber_license,medicine,strength,qty,controlled,status,dispensed_on,dispensed_by,override_reason,created_at) VALUES (?,?,?,?,?,?,?,?,?,'dispensed',?,?,?,?)",
        [f.rx_no, f.patient_name, f.patient_phone, f.prescriber, f.prescriber_license, f.medicine, f.strength, f.qty, f.controlled, f.dispensed_on, user.id, f.override, nowIso()]);
      // non-controlled items need no second check
      if (!f.controlled) await db.query("UPDATE dispensings SET status='verified', verified_at=? WHERE id=?", [nowIso(), r.lastId]);
      await audit(user, 'create', 'dispensing', r.lastId, f.rx_no + (f.override ? ' override: ' + f.override : ''));
      return { id: r.lastId };
    } catch (e) { if (e.unique) throw new HttpError(409, 'This prescription number is already in the register'); throw e; }
  });
  route('GET', '/dispensings/:id', ALL, async ({ params }) => {
    const id = int(params.id, 'id', { min: 1 });
    const d = await one(D_SQL + ' WHERE d.id = ?', [id]);
    if (!d) throw new HttpError(404, 'Entry not found');
    const amendments = (await db.query('SELECT a.*, u.name AS by_name FROM amendments a LEFT JOIN users u ON u.id=a.user_id WHERE dispensing_id = ? ORDER BY a.id', [id])).rows;
    return { dispensing: d, amendments };
  });
  // a second pharmacist must check controlled medicines; the person who dispensed cannot
  route('POST', '/dispensings/:id/verify', WRITE, async ({ user, params }) => {
    const id = int(params.id, 'id', { min: 1 });
    const d = await one('SELECT * FROM dispensings WHERE id = ?', [id]);
    if (!d) throw new HttpError(404, 'Entry not found');
    if (d.status !== 'dispensed') throw new HttpError(409, d.status === 'void' ? 'This entry is void' : 'Already verified');
    if (d.dispensed_by === user.id) throw new HttpError(403, 'A different pharmacist must verify this entry');
    const r = await db.query("UPDATE dispensings SET status='verified', verified_by=?, verified_at=? WHERE id=? AND status='dispensed'", [user.id, nowIso(), id]);
    if (!r.changes) throw new HttpError(409, 'Already verified');
    await audit(user, 'verify', 'dispensing', id);
    return { ok: true };
  });
  route('POST', '/dispensings/:id/void', ['admin'], async ({ user, params, body }) => {
    const id = int(params.id, 'id', { min: 1 });
    const reason = str(body.reason, 'reason', { required: true, max: 200 });
    const r = await db.query("UPDATE dispensings SET status='void', void_reason=? WHERE id=? AND status <> 'void'", [reason, id]);
    if (!r.changes) { if (!(await one('SELECT 1 AS x FROM dispensings WHERE id = ?', [id]))) throw new HttpError(404, 'Entry not found'); throw new HttpError(409, 'Already void'); }
    await audit(user, 'void', 'dispensing', id, reason);
    return { ok: true };
  });
  // entries are never edited: corrections are added as dated notes
  route('POST', '/dispensings/:id/amend', WRITE, async ({ user, params, body }) => {
    const id = int(params.id, 'id', { min: 1 });
    if (!(await one('SELECT 1 AS x FROM dispensings WHERE id = ?', [id]))) throw new HttpError(404, 'Entry not found');
    const note = str(body.note, 'note', { required: true, max: 500 });
    const r = await db.query('INSERT INTO amendments(dispensing_id,note,user_id,ts) VALUES (?,?,?,?)', [id, note, user.id, nowIso()]);
    await audit(user, 'amend', 'dispensing', id);
    return { id: r.lastId };
  });

  // ----- dashboard, audit, export -----
  route('GET', '/dashboard', ALL, async ({ query }) => {
    const today = date(query.today || todayUtc(), 'today');
    const n = async (sql, args = []) => (await one(sql, args)).n;
    const waiting = (await db.query(D_SQL + " WHERE d.status = 'dispensed' ORDER BY d.id LIMIT 50")).rows;
    return {
      today: await n("SELECT COUNT(*) AS n FROM dispensings WHERE dispensed_on = ? AND status <> 'void'", [today]),
      controlled_today: await n("SELECT COUNT(*) AS n FROM dispensings WHERE dispensed_on = ? AND controlled = 1 AND status <> 'void'", [today]),
      awaiting: await n("SELECT COUNT(*) AS n FROM dispensings WHERE status = 'dispensed'"),
      month: await n("SELECT COUNT(*) AS n FROM dispensings WHERE substr(dispensed_on,1,7) = ? AND status <> 'void'", [today.slice(0, 7)]),
      void_30d: await n("SELECT COUNT(*) AS n FROM dispensings WHERE status = 'void' AND dispensed_on >= ?", [addDays(today, -30)]),
      waiting
    };
  });
  route('GET', '/audit', ['admin'], async () => ({ audit: (await db.query('SELECT a.*, u.username FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200')).rows }));
  const EXPORTS = {
    register: { cols: ['rx_no', 'dispensed_on', 'patient_name', 'medicine', 'strength', 'qty', 'controlled', 'prescriber', 'prescriber_license', 'status', 'dispensed_by_name', 'verified_by_name', 'verified_at', 'override_reason', 'void_reason'], sql: D_SQL + ' ORDER BY d.dispensed_on, d.id' },
    controlled: { cols: ['rx_no', 'dispensed_on', 'patient_name', 'medicine', 'strength', 'qty', 'prescriber', 'prescriber_license', 'status', 'dispensed_by_name', 'verified_by_name', 'verified_at', 'override_reason'], sql: D_SQL + " WHERE d.controlled = 1 AND d.status <> 'void' ORDER BY d.dispensed_on, d.id" },
    amendments: { cols: ['rx_no', 'ts', 'note', 'by_name'], sql: 'SELECT d.rx_no, a.ts, a.note, u.name AS by_name FROM amendments a JOIN dispensings d ON d.id=a.dispensing_id LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id' }
  };
  route('GET', '/export/:kind', ALL, async ({ user, params }) => {
    const e = EXPORTS[params.kind];
    if (!e) throw new HttpError(404, 'Unknown export');
    const rows = (await db.query(e.sql)).rows;
    await audit(user, 'export', params.kind, null, rows.length + ' rows');
    return { csv: toCsv(e.cols, rows), filename: 'dispensing-' + params.kind + '-' + todayUtc() + '.csv' };
  });

  // ----- dispatcher -----
  async function handle({ method, path, query = {}, headers = {}, body }) {
    try {
      await init();
      path = path.replace(/^\/api/, '').replace(/\/+$/, '') || '/';
      for (const r of routes) {
        if (r.method !== method) continue;
        const m = r.re.exec(path);
        if (!m) continue;
        let user = null;
        if (r.roles) { user = await authenticate(headers); need(user, r.roles); }
        if (method !== 'GET' && (body === undefined || body === null || typeof body !== 'object' || Array.isArray(body))) body = {};
        const out = await r.fn({ user, params: m.groups || {}, query, body: body || {} });
        if (out && out.csv !== undefined) return { status: 200, headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="' + out.filename + '"' }, text: out.csv };
        return { status: 200, json: out };
      }
      return { status: 404, json: { error: 'Not found' } };
    } catch (e) {
      if (e instanceof HttpError) return { status: e.status, json: { error: e.message } };
      console.error('server error', e && e.message);
      return { status: 500, json: { error: 'Server error' } };
    }
  }
  return { handle };
}

module.exports = { createApp, hashPw, checkPw, addMinutes, toCsv };
