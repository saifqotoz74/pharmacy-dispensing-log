# Dispensing Log

A prescription dispensing register for a pharmacy. Every dispensed item is recorded with the patient, medicine, prescriber and who handed it out. Controlled medicines need a second pharmacist to verify them.

## What it does
- Real backend (Node, no dependencies) and a real database (Turso/libSQL in production, SQLite for tests and local use).
- Login with three roles: admin, pharmacist (staff) and viewer (read only). Several users at once. Lockout after 5 wrong passwords.
- New entry: prescription number (unique), patient, medicine, strength, quantity, prescriber, date (back-dating limited to 3 days).
- Controlled medicines: need the prescriber license number, start as "Needs check", and must be verified by a different pharmacist than the one who dispensed.
- Repeat guard: the same controlled medicine for the same patient within 14 days is blocked unless the pharmacist gives an override reason. The reason is stored.
- Entries are never edited. Corrections are added as dated notes. Only an admin can void an entry, with a reason.
- Search and filters on the register, and a dashboard with today's count and the second-check queue.
- Audit trail of every action (admin screen). CSV export of the full register, the controlled-drug register and the correction notes. Formula injection in CSV is blocked.
- Works on phone screens (checked at 390x844, no horizontal scroll).

## Run
```
npm test            # 7 API tests on in-memory SQLite
node server.js      # local, SQLite file dev.db
```
Production: set `TURSO_URL`, `TURSO_TOKEN`, `SESSION_SECRET` and deploy on Vercel. The first person to open a fresh deployment creates the admin account.

## Limits
- It does not link to stock. Use it next to a stock system.
- Times are stored in UTC. No printing layout and no patient-facing messages.
- This is a record-keeping tool. It does not replace legal controlled-drug registers where your regulator requires a specific paper or approved format.
