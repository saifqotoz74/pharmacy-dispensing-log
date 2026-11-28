// Append-only dispensing register. Each entry stores a hash of its content plus the previous entry's hash,
// so editing or deleting an old entry breaks the chain and verify() reports where.
// The hash (cyrb53) detects accidental or casual changes. It is not cryptographic security.
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}
const FIELDS = ["date", "drug", "strength", "qty", "patient", "prescriber", "pharmacist"];
const body = (e) => JSON.stringify([e.seq, ...FIELDS.map((f) => e[f]), e.prev]);
function append(log, d) {
  for (const f of ["date", "drug", "qty", "patient", "prescriber", "pharmacist"]) if (!String(d[f] ?? "").trim()) throw new Error("Missing: " + f);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) throw new Error("Date must be YYYY-MM-DD");
  if (!(Number(d.qty) > 0)) throw new Error("Quantity must be above zero");
  const e = { seq: log.length + 1, date: d.date, drug: d.drug.trim(), strength: (d.strength || "").trim(), qty: Number(d.qty), patient: d.patient.trim(), prescriber: d.prescriber.trim(), pharmacist: d.pharmacist.trim(), prev: log.length ? log[log.length - 1].hash : "GENESIS" };
  e.hash = cyrb53(body(e)); log.push(e); return e;
}
// Returns {ok:true} or {ok:false, at:seq, reason}
function verify(log) {
  for (let i = 0; i < log.length; i++) {
    const e = log[i], prev = i ? log[i - 1].hash : "GENESIS";
    if (e.seq !== i + 1) return { ok: false, at: i + 1, reason: "Entry missing or out of order" };
    if (e.prev !== prev) return { ok: false, at: e.seq, reason: "Link to previous entry broken" };
    if (cyrb53(body(e)) !== e.hash) return { ok: false, at: e.seq, reason: "Entry content was changed" };
  }
  return { ok: true };
}
function search(log, q) { q = (q || "").toLowerCase().trim(); return q ? log.filter((e) => FIELDS.some((f) => String(e[f]).toLowerCase().includes(q))) : log.slice(); }
function totals(log, drug) { return log.filter((e) => e.drug.toLowerCase() === drug.toLowerCase()).reduce((n, e) => n + e.qty, 0); }
function toCSV(log) { const q = (v) => '"' + String(v).replace(/"/g, '""') + '"'; return [["seq", ...FIELDS, "hash"].join(",")].concat(log.map((e) => [e.seq, ...FIELDS.map((f) => e[f]), e.hash].map(q).join(","))).join("\n"); }
if (typeof module !== "undefined") module.exports = { append, verify, search, totals, toCSV, cyrb53 };
