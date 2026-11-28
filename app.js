const KEY = "pharmacy-dispensing-log-v1";
const LOG = JSON.parse(localStorage.getItem(KEY) || "[]");
const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let view = "log", msg = "", q = "";
const today = () => new Date().toISOString().slice(0, 10);
function nav() {
  const n = document.getElementById("nav");
  n.innerHTML = "<h1>Dispensing Log</h1>" + [["log", "Register"], ["new", "New entry"]].map(([k, v]) => `<button data-v="${k}" aria-current="${k === view}">${v}</button>`).join("");
  n.onclick = (e) => { const b = e.target.closest("button"); if (b) { view = b.dataset.v; msg = ""; render(); } };
}
function render() {
  nav(); const m = document.getElementById("main"), v = verify(LOG);
  const status = v.ok ? `<span class="tag ok">Chain intact, ${LOG.length} entries</span>` : `<span class="tag bad">Problem at entry ${v.at}: ${esc(v.reason)}</span>`;
  if (view === "new") {
    m.innerHTML = `<h2>New entry</h2><div class="panel"><form id="f" class="row"><label>Date<input name="date" type="date" value="${today()}" required></label><label>Drug<input name="drug" required></label><label>Strength<input name="strength"></label><label>Quantity<input name="qty" type="number" min="1" required></label>
      <label>Patient ref<input name="patient" required></label><label>Prescriber<input name="prescriber" required></label><label>Pharmacist<input name="pharmacist" required></label><button class="btn">Add to register</button></form><div class="msg">${esc(msg)}</div>
      <p class="empty">Entries cannot be edited or deleted here. To correct a mistake, add a new entry that explains it. Use a patient reference, not a full name, if your rules allow.</p></div>`;
    m.querySelector("#f").onsubmit = (e) => { e.preventDefault(); try { append(LOG, Object.fromEntries(new FormData(e.target))); localStorage.setItem(KEY, JSON.stringify(LOG)); view = "log"; msg = ""; } catch (x) { msg = x.message; } render(); };
    return;
  }
  const rows = search(LOG, q).slice().reverse();
  m.innerHTML = `<h2>Register</h2><div class="panel"><div class="row"><label>Search<input id="q" value="${esc(q)}" placeholder="drug, patient, prescriber"></label><button class="btn ghost" id="csv">Download CSV</button><div>${status}</div></div>
    ${rows.length ? `<table><tr><th>#</th><th>Date</th><th>Drug</th><th class="n">Qty</th><th>Patient</th><th>Prescriber</th><th>Pharmacist</th></tr>${rows.map((e) => `<tr><td>${e.seq}</td><td>${e.date}</td><td>${esc(e.drug)} ${esc(e.strength)}</td><td class="n">${e.qty}</td><td>${esc(e.patient)}</td><td>${esc(e.prescriber)}</td><td>${esc(e.pharmacist)}</td></tr>`).join("")}</table>` : '<div class="empty">No entries.</div>'}</div>`;
  const qi = m.querySelector("#q"); qi.oninput = () => { q = qi.value; render(); const n = document.getElementById("q"); n.focus(); n.setSelectionRange(q.length, q.length); };
  m.querySelector("#csv").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([toCSV(LOG)], { type: "text/csv" })); a.download = "dispensing-log.csv"; a.click(); };
}
render();
