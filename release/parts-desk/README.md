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

## Operations
- Put it behind an HTTPS reverse proxy (deploy/nginx.conf.sample). Keep HOST=127.0.0.1.
- Health check: GET /api/health
- Backups: one per day in DATA_DIR/backups, last 14 kept. Copy them off the server.
- Restore: stop the service, replace DATA_DIR/parts-desk.db with a backup, delete the -wal and -shm files, start.
- Run one server process only. SQLite and the login limits assume a single process.
- Logs go to stdout.
