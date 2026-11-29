'use strict';
(function () {
  // ---------- tiny helpers ----------
  const $app = document.getElementById('app');
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v === false || v === null || v === undefined) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) { if (kid === null || kid === undefined || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))); }
    return el;
  }
  const money = (c) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const today = () => new Date().toLocaleDateString('en-CA');
  
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem('dispensing-log-session') || 'null'); } catch { session = null; }
  const save = (s) => { session = s; if (s) sessionStorage.setItem('dispensing-log-session', JSON.stringify(s)); else sessionStorage.removeItem('dispensing-log-session'); };

  async function api(method, path, body, raw) {
    const res = await fetch('/api' + path, {
      method, headers: Object.assign({ 'content-type': 'application/json' }, session ? { authorization: 'Bearer ' + session.token } : {}),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (raw && res.ok) return res;
    let j = {};
    try { j = await res.json(); } catch { /* not json */ }
    if (res.status === 401 && session) { save(null); render(); throw new Error('Session ended. Please sign in again.'); }
    if (!res.ok) throw new Error(j.error || 'Request failed (' + res.status + ')');
    return j;
  }
  function toast(msg) { const t = h('div', { class: 'toast', role: 'status' }, msg); document.body.append(t); setTimeout(() => t.remove(), 2600); }

  function modal(title, body) {
    const dlg = h('dialog', {}, h('h1', {}, title), body);
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal();
    return dlg;
  }
  function errBox() { return h('div', { class: 'err', role: 'alert', hidden: true }); }
  function showErr(box, e) { box.textContent = e.message || String(e); box.hidden = false; }
  // wrap a submit handler: disables the button, shows errors
  function form(fields, onSubmit, label, extra) {
    const err = errBox();
    const btn = h('button', { class: 'btn', type: 'submit' }, label);
    const f = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true; btn.disabled = true;
      try { await onSubmit(Object.fromEntries(new FormData(f).entries())); } catch (x) { showErr(err, x); } finally { btn.disabled = false; }
    } }, err, fields, h('div', { class: 'row' }, btn, extra));
    return f;
  }
  const field = (label, name, opts = {}) => {
    const id = 'f-' + name + Math.random().toString(36).slice(2, 6);
    let input;
    if (opts.options) input = h('select', { id, name }, opts.options.map(([v, t]) => h('option', { value: v, selected: String(opts.value) === String(v) }, t)));
    else if (opts.area) input = h('textarea', { id, name, maxlength: opts.max }, opts.value || '');
    else input = h('input', { id, name, type: opts.type || 'text', value: opts.value, autocomplete: opts.auto || 'off', inputmode: opts.mode, min: opts.min, step: opts.step, maxlength: opts.max, required: opts.required });
    return h('div', { class: 'field' }, h('label', { for: id }, label), input);
  };

  // ---------- auth screens ----------
  async function authScreen() {
    let needs = false;
    try { needs = (await api('GET', '/setup-status')).needs_setup; } catch (e) { $app.replaceChildren(h('div', { class: 'auth' }, h('div', { class: 'err' }, e.message))); return; }
    const f = needs
      ? form([field('Your name', 'name', { required: true, auto: 'name' }), field('Username', 'username', { required: true, auto: 'username' }), field('Password (8+ characters)', 'password', { type: 'password', auto: 'new-password' })],
        async (v) => { save(await api('POST', '/setup', v)); render(); }, 'Create admin account')
      : form([field('Username', 'username', { required: true, auto: 'username' }), field('Password', 'password', { type: 'password', auto: 'current-password' })],
        async (v) => { save(await api('POST', '/login', v)); location.hash = '#/dashboard'; render(); }, 'Sign in');
    $app.replaceChildren(h('div', { class: 'auth' }, h('h1', {}, 'Dispensing Log'),
      h('div', { class: 'card' }, needs ? h('p', { class: 'note' }, 'First run. This account becomes the admin and can add pharmacists and viewers.') : null, f)));
  }


  // ---------- shell ----------
  const NAV = [
    ['dashboard', 'Today', ['admin', 'staff', 'viewer']],
    ['register', 'Register', ['admin', 'staff', 'viewer']],
    ['team', 'Team', ['admin']],
    ['account', 'Account', ['admin', 'staff', 'viewer']]
  ];
  function shell(active, content) {
    const u = session.user;
    const nav = h('nav', { class: 'nav', 'aria-label': 'Main' }, h('div', { class: 'brand' }, 'Dispensing Log'),
      NAV.filter((n) => n[2].includes(u.role)).map((n) => h('a', { href: '#/' + n[0], class: active === n[0] ? 'on' : '', 'aria-current': active === n[0] ? 'page' : false }, n[1])),
      h('div', { class: 'who' }, u.name, h('br'), u.role));
    $app.replaceChildren(h('div', { class: 'shell' }, nav, h('main', {}, content)));
  }
  const canWrite = () => session.user.role !== 'viewer';
  const stat = (n, label, cls) => h('div', { class: 'stat' }, h('b', { class: cls || '' }, n), h('span', {}, label));
  const todayStr = () => new Date().toLocaleDateString('en-CA');
  const when = (ts) => ts.slice(0, 16).replace('T', ' ') + ' UTC';
  const stBadge = (d) => d.status === 'void' ? h('span', { class: 'badge bad' }, 'Void') : d.status === 'dispensed' ? h('span', { class: 'badge warn' }, 'Needs check') : h('span', { class: 'badge ok' }, 'Verified');
  const row = (d) => h('div', { class: 'item' }, h('div', { class: 'main' }, h('a', { class: 't', href: '#/entry/' + d.id }, d.rx_no + ' · ' + d.patient_name),
    h('div', { class: 'muted small' }, d.medicine + (d.strength ? ' ' + d.strength : '') + ' x' + d.qty + ' · ' + d.dispensed_on + (d.controlled ? ' · controlled' : ''))), stBadge(d));

  async function viewDashboard() {
    const d = await api('GET', '/dashboard?today=' + todayStr());
    const stats = h('div', { class: 'stats' }, stat(d.today, 'Dispensed today'), stat(d.controlled_today, 'Controlled today'), stat(d.awaiting, 'Waiting for second check', d.awaiting ? 'neg' : ''), stat(d.month, 'This month'), stat(d.void_30d, 'Void, 30 days'));
    const list = h('div', { class: 'card' }, h('h2', {}, 'Waiting for a second pharmacist'), d.waiting.length ? d.waiting.map(row) : h('p', { class: 'muted' }, 'Nothing waiting.'));
    shell('dashboard', [h('div', { class: 'row sp' }, h('h1', {}, 'Today'), canWrite() ? h('button', { class: 'btn', onclick: () => entryDialog() }, 'New entry') : null), stats, list]);
  }

  function entryDialog() {
    let dlg;
    const f = form([field('Prescription number', 'rx_no', { required: true, max: 40 }), field('Patient name', 'patient_name', { required: true, max: 100 }), field('Patient phone', 'patient_phone', { type: 'tel', mode: 'tel', max: 30 }),
      field('Medicine', 'medicine', { required: true, max: 120 }), field('Strength', 'strength', { max: 40 }), field('Quantity', 'qty', { type: 'number', mode: 'numeric', min: 1, value: 1 }),
      field('Prescriber', 'prescriber', { required: true, max: 100 }), field('Prescriber license (needed if controlled)', 'prescriber_license', { max: 40 }),
      field('Controlled medicine', 'controlled', { options: [['0', 'No'], ['1', 'Yes, needs a second check']], value: '0' }), field('Date', 'dispensed_on', { type: 'date', value: todayStr() }),
      field('Override reason (only if the app asks)', 'override_reason', { max: 200 })],
    async (v) => {
      const body = Object.assign({}, v, { qty: Number(v.qty), controlled: v.controlled === '1' });
      const r = await api('POST', '/dispensings', body); dlg.close(); toast('Saved'); location.hash = '#/entry/' + r.id; render();
    }, 'Save', h('button', { class: 'btn alt', type: 'button', onclick: () => dlg.close() }, 'Close'));
    dlg = modal('New entry', f);
  }

  async function viewRegister() {
    const q = h('input', { type: 'search', placeholder: 'Search rx, patient, medicine, prescriber', 'aria-label': 'Search', class: 'grow' });
    const st = h('select', { 'aria-label': 'Status' }, [['', 'All'], ['dispensed', 'Needs check'], ['verified', 'Verified'], ['void', 'Void']].map(([v, t]) => h('option', { value: v }, t)));
    const ct = h('select', { 'aria-label': 'Type' }, [['', 'All medicines'], ['1', 'Controlled only']].map(([v, t]) => h('option', { value: v }, t)));
    const list = h('div', { class: 'card' });
    async function load() {
      const p = new URLSearchParams(); if (q.value.trim()) p.set('q', q.value.trim()); if (st.value) p.set('status', st.value); if (ct.value) p.set('controlled', '1');
      const r = await api('GET', '/dispensings?' + p);
      list.replaceChildren(...(r.dispensings.length ? r.dispensings.map(row) : [h('p', { class: 'muted' }, 'No entries match.')]));
    }
    let t; const go = () => { clearTimeout(t); t = setTimeout(() => load().catch((e) => toast(e.message)), 200); };
    q.addEventListener('input', go); st.addEventListener('change', go); ct.addEventListener('change', go);
    shell('register', [h('div', { class: 'row sp' }, h('h1', {}, 'Register'), canWrite() ? h('button', { class: 'btn', onclick: () => entryDialog() }, 'New entry') : null), h('div', { class: 'row', style: 'margin-bottom:12px' }, q, st, ct), list]);
    await load();
  }

  function noteDialog(title, label, path, btnLabel) {
    let dlg;
    const f = form([field(label, 'text', { area: true, max: 500, required: true })], async (v) => {
      await api('POST', path, path.endsWith('/void') ? { reason: v.text } : { note: v.text }); dlg.close(); toast('Saved'); render();
    }, btnLabel, h('button', { class: 'btn alt', type: 'button', onclick: () => dlg.close() }, 'Close'));
    dlg = modal(title, f);
  }

  async function viewEntry(id) {
    const r = await api('GET', '/dispensings/' + id);
    const d = r.dispensing;
    const kv = (k, v) => v ? h('div', { class: 'item small' }, h('div', { class: 'main muted' }, k), h('div', {}, v)) : null;
    const open = d.status !== 'void';
    const info = h('div', { class: 'card' }, h('div', { class: 'row sp' }, h('h1', { style: 'margin-bottom:4px' }, d.rx_no), stBadge(d)),
      kv('Patient', d.patient_name), kv('Phone', d.patient_phone), kv('Medicine', d.medicine + (d.strength ? ' ' + d.strength : '') + ' x' + d.qty), kv('Date', d.dispensed_on), kv('Controlled', d.controlled ? 'Yes' : ''),
      kv('Prescriber', d.prescriber + (d.prescriber_license ? ' (' + d.prescriber_license + ')' : '')), kv('Dispensed by', d.dispensed_by_name), kv('Verified by', d.verified_by_name ? d.verified_by_name + ' · ' + when(d.verified_at) : ''),
      kv('Override reason', d.override_reason), kv('Void reason', d.void_reason),
      h('div', { class: 'actions', style: 'margin-top:10px' },
        canWrite() && d.status === 'dispensed' ? h('button', { class: 'btn sm', onclick: async () => { try { await api('POST', '/dispensings/' + id + '/verify', {}); toast('Verified'); render(); } catch (e) { toast(e.message); } } }, 'Verify as second pharmacist') : null,
        canWrite() && open ? h('button', { class: 'btn sm alt', onclick: () => noteDialog('Add correction note', 'Note', '/dispensings/' + id + '/amend', 'Save note') }, 'Add note') : null,
        session.user.role === 'admin' && open ? h('button', { class: 'btn sm danger', onclick: () => noteDialog('Void entry', 'Reason', '/dispensings/' + id + '/void', 'Void entry') }, 'Void') : null));
    const notes = h('div', { class: 'card' }, h('h2', {}, 'Correction notes'), r.amendments.length ? r.amendments.map((a) => h('div', { class: 'item small' }, h('div', { class: 'main' }, a.note, h('div', { class: 'muted' }, (a.by_name || '') + ' · ' + when(a.ts))))) : h('p', { class: 'muted' }, 'No notes. Entries are never edited, corrections are added as notes.'));
    shell('register', [h('p', {}, h('a', { href: '#/register' }, 'Back to register')), info, notes]);
  }

  async function viewTeam() {
    const [u, a] = await Promise.all([api('GET', '/users'), api('GET', '/audit')]);
    const rows = u.users.map((x) => h('div', { class: 'item' }, h('div', { class: 'main' }, h('div', { class: 't' }, x.name), h('div', { class: 'muted small' }, x.username + ' · ' + x.role)), x.active ? null : h('span', { class: 'badge bad' }, 'Disabled'), h('div', { class: 'actions' }, h('button', { class: 'btn sm alt', onclick: () => userDialog(x) }, 'Edit'))));
    const log = h('div', { class: 'card' }, h('h2', {}, 'Recent activity'), a.audit.slice(0, 40).map((e) => h('div', { class: 'item small' }, h('div', { class: 'main' }, (e.username || 'system') + ' ' + e.action + ' ' + e.entity + (e.entity_id ? ' #' + e.entity_id : ''), e.detail ? h('span', { class: 'muted' }, ' · ' + e.detail) : null), h('div', { class: 'muted' }, e.ts.slice(0, 16).replace('T', ' ')))));
    shell('team', [h('div', { class: 'row sp' }, h('h1', {}, 'Team'), h('button', { class: 'btn', onclick: () => userDialog() }, 'Add user')), h('div', { class: 'card' }, rows), log]);
  }
  function userDialog(x) {
    let dlg;
    const f = form([field('Name', 'name', { value: x && x.name, required: true, max: 80 }), x ? null : field('Username', 'username', { required: true, max: 40 }),
      field('Role', 'role', { options: [['staff', 'Pharmacist'], ['viewer', 'Viewer (read only)'], ['admin', 'Admin']], value: x ? x.role : 'staff' }),
      x ? field('Status', 'active', { options: [['1', 'Active'], ['0', 'Disabled']], value: x.active ? '1' : '0' }) : null,
      field(x ? 'New password (leave empty to keep)' : 'Password (8+ characters)', 'password', { type: 'password', auto: 'new-password' })],
    async (v) => {
      if (x) { const body = { name: v.name, role: v.role, active: v.active === '1' }; if (v.password) body.password = v.password; await api('PATCH', '/users/' + x.id, body); } else await api('POST', '/users', v);
      dlg.close(); toast('Saved'); render();
    }, 'Save', h('button', { class: 'btn alt', type: 'button', onclick: () => dlg.close() }, 'Close'));
    dlg = modal(x ? 'Edit user' : 'Add user', f);
  }

  function viewAccount() {
    const u = session.user;
    const pw = form([field('Current password', 'current_password', { type: 'password', auto: 'current-password' }), field('New password (8+ characters)', 'new_password', { type: 'password', auto: 'new-password' })],
      async (v) => { await api('POST', '/password', v); toast('Password changed'); pw.reset(); }, 'Change password');
    const dl = (kind) => h('button', { class: 'btn alt', onclick: async () => {
      try { const res = await api('GET', '/export/' + kind, undefined, true); const blob = await res.blob(); const a = h('a', { href: URL.createObjectURL(blob), download: 'dispensing-' + kind + '.csv' }); document.body.append(a); a.click(); a.remove(); } catch (e) { toast(e.message); }
    } }, kind[0].toUpperCase() + kind.slice(1));
    shell('account', [h('h1', {}, 'Account'), h('div', { class: 'card' }, h('p', {}, u.name + ' · ' + u.role + ' · ' + u.username)), h('div', { class: 'card' }, h('h2', {}, 'Change password'), pw),
      h('div', { class: 'card' }, h('h2', {}, 'Export CSV'), h('div', { class: 'row' }, dl('register'), dl('controlled'), dl('amendments'))),
      h('button', { class: 'btn danger', onclick: () => { save(null); render(); } }, 'Sign out')]);
  }

  // ---------- router ----------
  let busy = 0;
  async function render() {
    const n = ++busy;
    document.querySelectorAll('dialog').forEach((d) => d.close());
    if (!session) return authScreen();
    const parts = (location.hash.replace(/^#\//, '') || 'dashboard').split('/');
    try {
      switch (parts[0]) {
        case 'register': await viewRegister(); break;
        case 'entry': await viewEntry(parts[1]); break;
        case 'team': if (session.user.role !== 'admin') throw new Error('Not available for your role'); await viewTeam(); break;
        case 'account': viewAccount(); break;
        default: await viewDashboard();
      }
    } catch (e) {
      if (n !== busy || !session) return;
      shell('dashboard', [h('div', { class: 'err' }, e.message), h('a', { href: '#/dashboard' }, 'Back to today')]);
    }
  }
  window.addEventListener('hashchange', render);
  render();
})();
