# 3Lines Parts Desk

Internal spare parts, lot traceability and purchasing system. Node.js, Express and SQLite.
Interface in English and Arabic.

## Requirements
Node.js 22.13 or newer. Tested on Node 26.13. It uses node:sqlite, which is newer than the rest of Node's standard library.

## First start
    npm ci --omit=dev
    copy .env.example .env      (then set ADMIN_PASSWORD, 12 or more characters)
    node --env-file=.env server.js

Sign in as the admin, set a new password, then remove ADMIN_PASSWORD from .env.
Add users, parts and opening stock from the Admin tab.

## Demo data
Run with SEED_DEMO=true on an empty DATA_DIR. Accounts: tech, super, store, admin (password demo1234). Never use demo mode with real data.

## Tests
    npm install
    node tests/production.test.js

## Features beyond the lessons

These parts of the product are built from `build-source/product/`, not from the typing lessons.

### Alternate part numbers
- Admin links two parts in Admin > Alternate part numbers, with the approval reference (IPC, service bulletin).
  "Both ways" means each part can replace the other. Without it, only the second part can replace the first.
- A technician sees free alternates under the request form when the chosen part has any.
- A supervisor opens Alternates on a submitted request and switches it to an alternate that has enough free stock.
  The change and its reason go into the request history.
- When approval fails for lack of stock, the message lists free alternates at that station.

### Suspect parts
- A supervisor or storekeeper presses Suspect on a lot. Every station's stock of that lot number stops at once.
- The Suspect parts tab lists each report with every aircraft and work order that already received the lot. Print it for the quality team.
- A supervisor or admin closes the report: Clear and release puts the stock back, Scrap all stock removes it and records the stock movement.
- While a report is open, a normal hold on the same lot cannot be released.

### Rotables and repair
- A storekeeper registers a serialised unit removed from an aircraft (part, serial, aircraft, work order, reason).
- A supervisor sends it to a repair shop with the expected days and the quote. Late repairs are marked in red.
- The storekeeper at that station receives it back with the release certificate. It becomes a lot named `SN-<serial>` with quantity 1, ready to issue.
- A supervisor can scrap a unit that is beyond repair.

### Import from Excel or CSV
- Admin > Import. Choose Parts, Opening stock or Alternate part numbers, download the template, fill it in Excel.
- Accepts .xlsx (first sheet) and .csv. Up to 5000 rows per file.
- Check file shows every problem with its row number. Nothing is saved until every row is correct and you press Import.
  The whole file is saved in one transaction, so it is all or nothing.

### Fixes in the product copy
- A supervisor can release only lots at their own station. Any storekeeper can still hold any lot, for safety.
- Release works only on lots that are on hold, and hold only on available lots.
- Reorder no longer lists parts with a suggested quantity of 0.
- Sign out and server error pages no longer leave a confusing message.

## Operations
- Put it behind an HTTPS reverse proxy (deploy/nginx.conf.sample). Keep HOST=127.0.0.1.
- Health check: GET /api/health
- Backups: one per day in DATA_DIR/backups, last 14 kept. Copy them off the server.
- Restore: stop the service, replace DATA_DIR/parts-desk.db with a backup, delete the -wal and -shm files, start.
- Run one server process only. SQLite and the login limits assume a single process.
- Logs go to stdout.
