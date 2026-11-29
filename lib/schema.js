'use strict';
module.exports = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','staff','viewer')), pw TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS dispensings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, rx_no TEXT NOT NULL UNIQUE,
    patient_name TEXT NOT NULL, patient_phone TEXT NOT NULL DEFAULT '',
    prescriber TEXT NOT NULL, prescriber_license TEXT NOT NULL DEFAULT '',
    medicine TEXT NOT NULL, strength TEXT NOT NULL DEFAULT '', qty INTEGER NOT NULL CHECK (qty > 0),
    controlled INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'dispensed' CHECK (status IN ('dispensed','verified','void')),
    dispensed_on TEXT NOT NULL, dispensed_by INTEGER NOT NULL, verified_by INTEGER, verified_at TEXT NOT NULL DEFAULT '',
    void_reason TEXT NOT NULL DEFAULT '', override_reason TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS disp_day ON dispensings(dispensed_on)`,
  `CREATE INDEX IF NOT EXISTS disp_patient ON dispensings(patient_name, medicine)`,
  `CREATE TABLE IF NOT EXISTS amendments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, dispensing_id INTEGER NOT NULL REFERENCES dispensings(id),
    note TEXT NOT NULL, user_id INTEGER, ts TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, user_id INTEGER, action TEXT NOT NULL,
    entity TEXT NOT NULL, entity_id INTEGER, detail TEXT NOT NULL DEFAULT '')`,
  `CREATE TABLE IF NOT EXISTS login_attempts (
    username TEXT PRIMARY KEY, fails INTEGER NOT NULL DEFAULT 0, locked_until TEXT NOT NULL DEFAULT '')`
];
