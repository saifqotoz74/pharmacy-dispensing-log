# Pharmacy Dispensing Log

An append-only register of dispensed medicines (drug, strength, quantity, patient reference, prescriber, pharmacist). Each entry stores a hash of its content and of the entry before it, so changing or deleting an old entry shows up as "chain broken at entry N". Static page, data saved in the browser (localStorage).

## What it does
- Add entries; there is no edit or delete. Corrections are new entries.
- Search the register, see running verification status, download CSV.

## Limits
The hash (cyrb53) catches accidental and casual changes. It is not cryptographic: someone who knows the scheme and can edit browser storage can recompute the whole chain. It is not a legal controlled-substance register and does not replace one your regulator requires. Single browser, no login.

## Run
Open `index.html`.

## Test
`node test.js` (chain linking, tamper detection including a re-hashed entry, validation, search, totals, CSV).
