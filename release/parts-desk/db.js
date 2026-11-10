const { DatabaseSync } = require("node:sqlite");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");

const dataDir = process.env.DATA_DIR || __dirname;
fs.mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(path.join(dataDir, "parts-desk.db"));
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA busy_timeout = 5000");
db.exec("PRAGMA foreign_keys = ON");

function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return salt + ":" + hash;
}

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    full_name TEXT NOT NULL,
    role TEXT NOT NULL,
    station TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    must_change INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS parts (
    id INTEGER PRIMARY KEY,
    number TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    ata TEXT NOT NULL,
    unit TEXT NOT NULL,
    condition TEXT NOT NULL,
    minimum INTEGER NOT NULL,
    unit_cost INTEGER NOT NULL,
    supplier TEXT NOT NULL,
    lead_days INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY,
    part_id INTEGER NOT NULL REFERENCES parts(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    priority TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Submitted',
    work_order TEXT NOT NULL,
    aircraft TEXT NOT NULL,
    station TEXT NOT NULL,
    note TEXT NOT NULL,
    requested_by TEXT NOT NULL REFERENCES users(username),
    opened_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES requests(id),
    action TEXT NOT NULL,
    actor TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    username TEXT NOT NULL REFERENCES users(username),
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    ip TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lots (
    id INTEGER PRIMARY KEY,
    part_id INTEGER NOT NULL REFERENCES parts(id),
    lot_number TEXT NOT NULL,
    certificate TEXT NOT NULL,
    station TEXT NOT NULL,
    bin TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    status TEXT NOT NULL DEFAULT 'Available',
    hold_reason TEXT,
    received_at INTEGER NOT NULL,
    expires_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS issues (
    id INTEGER PRIMARY KEY,
    request_id INTEGER NOT NULL REFERENCES requests(id),
    lot_id INTEGER NOT NULL REFERENCES lots(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS purchase_orders (
    id INTEGER PRIMARY KEY,
    part_id INTEGER NOT NULL REFERENCES parts(id),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    received INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'Open',
    created_by TEXT NOT NULL,
    ordered_at INTEGER NOT NULL,
    expected_at INTEGER NOT NULL,
    received_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS movements (
    id INTEGER PRIMARY KEY,
    part_id INTEGER NOT NULL REFERENCES parts(id),
    change INTEGER NOT NULL,
    reference TEXT NOT NULL,
    actor TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_lots_part ON lots(part_id, station);
  CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
  CREATE INDEX IF NOT EXISTS idx_issues_lot ON issues(lot_id);
  CREATE INDEX IF NOT EXISTS idx_issues_at ON issues(at);
  CREATE INDEX IF NOT EXISTS idx_events_request ON events(request_id);
  CREATE INDEX IF NOT EXISTS idx_movements_part ON movements(part_id);
`);

const HOUR = 3600000;
const DAY = 24 * HOUR;

function loadSeed() {
  const seed = require("./seed-data.json");
  const now = Date.now();
  const addUser = db.prepare("INSERT INTO users (username, password, full_name, role, station) VALUES (?, ?, ?, ?, ?)");
  for (const user of seed.users) {
    addUser.run(user.username, hashPassword("demo1234"), user.fullName, user.role, user.station);
  }
  const addPart = db.prepare("INSERT INTO parts (number, name, ata, unit, condition, minimum, unit_cost, supplier, lead_days) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  const partIds = new Map();
  for (const part of seed.parts) {
    const done = addPart.run(part.number, part.name, part.ata, part.unit, part.condition, part.minimum, part.unitCost, part.supplier, part.leadDays);
    partIds.set(part.number, Number(done.lastInsertRowid));
  }
  const addLot = db.prepare("INSERT INTO lots (part_id, lot_number, certificate, station, bin, quantity, received_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  const lotIds = new Map();
  for (const lot of seed.lots) {
    const expires = lot.expiresInDays ? now + lot.expiresInDays * DAY : null;
    const done = addLot.run(partIds.get(lot.part), lot.lotNumber, lot.certificate, lot.station, lot.bin, lot.quantity, now - lot.receivedDaysAgo * DAY, expires);
    lotIds.set(lot.lotNumber, Number(done.lastInsertRowid));
  }
  const addRequest = db.prepare(`INSERT INTO requests (part_id, quantity, priority, status, work_order, aircraft, station, note, requested_by, opened_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const addEvent = db.prepare("INSERT INTO events (request_id, action, actor, at) VALUES (?, ?, ?, ?)");
  const addIssue = db.prepare("INSERT INTO issues (request_id, lot_id, quantity, at) VALUES (?, ?, ?, ?)");
  for (const item of seed.requests) {
    const done = addRequest.run(partIds.get(item.part), item.quantity, item.priority, item.status, item.workOrder, item.aircraft, item.station, item.note, item.requestedBy, now - item.ageHours * HOUR);
    const requestId = Number(done.lastInsertRowid);
    for (const event of item.events) {
      addEvent.run(requestId, event.action, event.actor, now - event.ageHours * HOUR);
    }
    for (const issue of item.issues || []) {
      addIssue.run(requestId, lotIds.get(issue.lot), issue.quantity, now - issue.ageHours * HOUR);
    }
  }
  const addOrder = db.prepare(`INSERT INTO purchase_orders (part_id, quantity, received, status, created_by, ordered_at, expected_at, received_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const order of seed.purchaseOrders) {
    const received = order.receivedDaysAgo === null ? null : now - order.receivedDaysAgo * DAY;
    addOrder.run(partIds.get(order.part), order.quantity, order.received, order.status, "Khalid Al-Shehri", now - order.orderedDaysAgo * DAY, now - order.expectedDaysAgo * DAY, received);
  }
}

const { total } = db.prepare("SELECT COUNT(*) AS total FROM users").get();
if (total === 0 && process.env.SEED_DEMO === "true") {
  db.exec("BEGIN");
  loadSeed();
  db.exec("COMMIT");
} else if (total === 0) {
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  if (!username || !password || password.length < 12) {
    throw new Error("First start needs ADMIN_USERNAME and ADMIN_PASSWORD with at least 12 characters");
  }
  db.prepare("INSERT INTO users (username, password, full_name, role, station, must_change) VALUES (?, ?, ?, 'admin', 'ALL', 1)").run(username, hashPassword(password), "System Administrator");
}

module.exports = { db, hashPassword };
