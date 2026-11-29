'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../lib/app');
const { createSqlite } = require('../lib/db-sqlite');

async function setup() {
  const app = createApp(createSqlite(':memory:'), { secret: 'test-secret-test-secret' });
  const call = async (method, path, body, token, query) => {
    const r = await app.handle({ method, path, body, query: query || {}, headers: token ? { authorization: 'Bearer ' + token } : {} });
    return { status: r.status, body: r.json, text: r.text, headers: r.headers };
  };
  const admin = (await call('POST', '/api/setup', { name: 'Admin', username: 'admin', password: 'admin-pass-1' })).body.token;
  const mk = async (username, role) => {
    const r = await call('POST', '/api/users', { username, name: username, role, password: 'password-' + username }, admin);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return { id: r.body.id, token: (await call('POST', '/api/login', { username, password: 'password-' + username })).body.token };
  };
  return { call, admin, s: await mk('mona', 'staff'), s2: await mk('omar', 'staff'), v: await mk('viewer1', 'viewer') };
}
const day = (n) => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
const rx = (o) => Object.assign({ rx_no: 'rx-1001', patient_name: 'Hoda Said', patient_phone: '0100 111 2222', prescriber: 'Dr. Adel', medicine: 'Amoxicillin', strength: '500mg', qty: 21 }, o);
const ctl = (o) => rx(Object.assign({ rx_no: 'rx-2001', medicine: 'Tramadol', strength: '50mg', qty: 10, controlled: true, prescriber_license: 'L-8841' }, o));

test('setup, login, lockout, auth required', async () => {
  const { call } = await setup();
  assert.equal((await call('GET', '/api/dispensings')).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/login', { username: 'admin', password: 'bad' + i })).status, 401);
  assert.equal((await call('POST', '/api/login', { username: 'admin', password: 'admin-pass-1' })).status, 429);
});

test('create: staff only, rx number unique and upper-cased, validation', async () => {
  const c = await setup();
  const ok = await c.call('POST', '/api/dispensings', rx(), c.s.token);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await c.call('POST', '/api/dispensings', rx({ patient_name: 'Other' }), c.s.token)).status, 409);
  assert.equal((await c.call('POST', '/api/dispensings', rx({ rx_no: 'rx-3' }), c.v.token)).status, 403);
  assert.equal((await c.call('POST', '/api/dispensings', rx({ rx_no: 'rx-4', qty: 0 }), c.s.token)).status, 400);
  assert.equal((await c.call('POST', '/api/dispensings', rx({ rx_no: 'rx-5', medicine: '' }), c.s.token)).status, 400);
  assert.equal((await c.call('POST', '/api/dispensings', rx({ rx_no: 'rx-6', dispensed_on: day(2) }), c.s.token)).status, 400);
  assert.equal((await c.call('POST', '/api/dispensings', rx({ rx_no: 'rx-7', dispensed_on: day(-10) }), c.s.token)).status, 400);
  const list = (await c.call('GET', '/api/dispensings', null, c.v.token)).body.dispensings;
  assert.equal(list.length, 1); assert.equal(list[0].rx_no, 'RX-1001'); assert.equal(list[0].status, 'verified');
});

test('controlled: needs license, starts unverified, second pharmacist verifies', async () => {
  const c = await setup();
  assert.equal((await c.call('POST', '/api/dispensings', ctl({ prescriber_license: '' }), c.s.token)).status, 400);
  const id = (await c.call('POST', '/api/dispensings', ctl(), c.s.token)).body.id;
  const get = async () => (await c.call('GET', '/api/dispensings/' + id, null, c.v.token)).body.dispensing;
  assert.equal((await get()).status, 'dispensed');
  assert.equal((await c.call('POST', `/api/dispensings/${id}/verify`, {}, c.s.token)).status, 403, 'same person');
  assert.equal((await c.call('POST', `/api/dispensings/${id}/verify`, {}, c.v.token)).status, 403, 'viewer');
  assert.equal((await c.call('POST', `/api/dispensings/${id}/verify`, {}, c.s2.token)).status, 200);
  const d = await get(); assert.equal(d.status, 'verified'); assert.equal(d.verified_by_name, 'omar');
  assert.equal((await c.call('POST', `/api/dispensings/${id}/verify`, {}, c.admin)).status, 409);
});

test('controlled repeat inside 14 days is blocked unless a reason is given', async () => {
  const c = await setup();
  assert.equal((await c.call('POST', '/api/dispensings', ctl(), c.s.token)).status, 200);
  const again = await c.call('POST', '/api/dispensings', ctl({ rx_no: 'rx-2002', patient_name: 'hoda said' }), c.s.token);
  assert.equal(again.status, 409); assert.match(again.body.error, /override/i);
  const ok = await c.call('POST', '/api/dispensings', ctl({ rx_no: 'rx-2002', override_reason: 'Doctor called, dose raised' }), c.s.token);
  assert.equal(ok.status, 200);
  const other = await c.call('POST', '/api/dispensings', ctl({ rx_no: 'rx-2003', patient_name: 'Someone Else' }), c.s.token);
  assert.equal(other.status, 200);
});

test('void is admin only, needs a reason, cannot repeat; amend adds a note', async () => {
  const c = await setup();
  const id = (await c.call('POST', '/api/dispensings', rx(), c.s.token)).body.id;
  assert.equal((await c.call('POST', `/api/dispensings/${id}/void`, { reason: 'typo' }, c.s.token)).status, 403);
  assert.equal((await c.call('POST', `/api/dispensings/${id}/void`, {}, c.admin)).status, 400);
  assert.equal((await c.call('POST', `/api/dispensings/${id}/amend`, { note: 'Qty should be 14' }, c.s.token)).status, 200);
  assert.equal((await c.call('POST', `/api/dispensings/${id}/amend`, { note: 'x' }, c.v.token)).status, 403);
  assert.equal((await c.call('POST', `/api/dispensings/${id}/void`, { reason: 'wrong patient' }, c.admin)).status, 200);
  assert.equal((await c.call('POST', `/api/dispensings/${id}/void`, { reason: 'again' }, c.admin)).status, 409);
  const d = (await c.call('GET', '/api/dispensings/' + id, null, c.v.token)).body;
  assert.equal(d.dispensing.status, 'void'); assert.equal(d.amendments.length, 1);
  assert.equal((await c.call('GET', '/api/dispensings/9999', null, c.v.token)).status, 404);
});

test('search, filters and dashboard counts', async () => {
  const c = await setup();
  await c.call('POST', '/api/dispensings', rx(), c.s.token);
  await c.call('POST', '/api/dispensings', ctl(), c.s.token);
  const q = async (query) => (await c.call('GET', '/api/dispensings', null, c.v.token, query)).body.dispensings;
  assert.equal((await q({ q: 'tram' })).length, 1);
  assert.equal((await q({ q: '%' })).length, 0, 'wildcards are escaped');
  assert.equal((await q({ controlled: '1' })).length, 1);
  assert.equal((await q({ status: 'dispensed' })).length, 1);
  assert.equal((await c.call('GET', '/api/dispensings', null, c.v.token, { status: 'bogus' })).status, 400);
  const d = (await c.call('GET', '/api/dashboard', null, c.v.token)).body;
  assert.equal(d.today, 2); assert.equal(d.controlled_today, 1); assert.equal(d.awaiting, 1); assert.equal(d.waiting.length, 1);
});

test('export, audit trail, formula injection blocked', async () => {
  const c = await setup();
  await c.call('POST', '/api/dispensings', ctl({ patient_name: '=cmd|x' }), c.s.token);
  const ex = await c.call('GET', '/api/export/controlled', null, c.v.token);
  assert.equal(ex.status, 200); assert.match(ex.text, /rx_no,dispensed_on/); assert.match(ex.text, /'=cmd/);
  assert.equal((await c.call('GET', '/api/export/nope', null, c.v.token)).status, 404);
  assert.equal((await c.call('GET', '/api/audit', null, c.s.token)).status, 403);
  const a = (await c.call('GET', '/api/audit', null, c.admin)).body.audit;
  assert.ok(a.some((x) => x.action === 'create' && x.entity === 'dispensing'));
  assert.ok(a.some((x) => x.action === 'export'));
});
