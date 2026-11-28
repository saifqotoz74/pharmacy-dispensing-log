const a = require("assert"), c = require("./core");
const log = [], base = { date: "2026-11-28", drug: "Tramadol", strength: "50mg", qty: 20, patient: "P-1042", prescriber: "Dr. Samir", pharmacist: "H. Nabil" };
c.append(log, base); c.append(log, { ...base, qty: 10, patient: "P-2001" }); c.append(log, { ...base, drug: "Codeine", qty: 5 });
a.deepStrictEqual(c.verify(log), { ok: true });
a.strictEqual(log[1].prev, log[0].hash);
a.strictEqual(c.totals(log, "tramadol"), 30);
a.strictEqual(c.search(log, "p-2001").length, 1); a.strictEqual(c.search(log, "").length, 3);
// tampering is detected
const t1 = JSON.parse(JSON.stringify(log)); t1[0].qty = 2;
a.deepStrictEqual(c.verify(t1), { ok: false, at: 1, reason: "Entry content was changed" });
const t2 = JSON.parse(JSON.stringify(log)); t2.splice(1, 1);
a.strictEqual(c.verify(t2).ok, false);
const t3 = JSON.parse(JSON.stringify(log)); t3[1].qty = 99; t3[1].hash = c.cyrb53(JSON.stringify([2, ...["date", "drug", "strength", "qty", "patient", "prescriber", "pharmacist"].map((f) => t3[1][f]), t3[1].prev]));
a.deepStrictEqual(c.verify(t3), { ok: false, at: 3, reason: "Link to previous entry broken" }); // re-hashing one entry still breaks the next link
// validation
a.throws(() => c.append(log, { ...base, patient: "" }), /Missing: patient/);
a.throws(() => c.append(log, { ...base, qty: 0 }), /Quantity/);
a.throws(() => c.append(log, { ...base, date: "28/11/2026" }), /Date/);
a.strictEqual(log.length, 3);
a.ok(c.toCSV(log).split("\n")[1].includes('"Tramadol"'));
console.log("ok");
