const express = require("express");
const path = require("node:path");
const fs = require("node:fs");
const { db, hashPassword } = require("./db");
const { login, logout, requireUser, requireSession, requireRole, changePassword, setPassword } = require("./auth");
const features = require("./features");

const app = express();
const HOUR = 3600000;
const DAY = 24 * HOUR;
const limits = { AOG: 4, Urgent: 24, Routine: 72 };
const flow = {
  Submitted: { next: "Approved", role: "supervisor" },
  Approved: { next: "Issued", role: "storekeeper" }
};

app.disable("x-powered-by");
if (process.env.TRUST_PROXY === "true") {
  app.set("trust proxy", 1);
}

app.use((req, res, next) => {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Referrer-Policy", "no-referrer");
  res.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  res.set("Cache-Control", "no-store");
  if (process.env.ALLOW_FRAME !== "true") {
    res.set("X-Frame-Options", "DENY");
    res.set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  }
  next();
});

app.use((req, res, next) => {
  const started = Date.now();
  res.on("finish", () => {
    if (req.path.startsWith("/api/")) {
      console.log(new Date().toISOString(), req.method, req.path, res.statusCode, Date.now() - started + "ms", req.user ? req.user.username : "-");
    }
    if (req.method !== "GET" && req.user && res.statusCode < 400) {
      try {
        db.prepare("INSERT INTO audit_log (actor, action, ip, at) VALUES (?, ?, ?, ?)").run(req.user.username, req.method + " " + req.path, req.ip || "-", Date.now());
      } catch (error) {
        console.error("Audit failed", error.message);
      }
    }
  });
  next();
});
const smallJson = express.json();
const importJson = express.json({ limit: "12mb" });
app.use((req, res, next) => (req.path.startsWith("/api/import/") ? importJson : smallJson)(req, res, next));
app.use(express.static(path.join(__dirname, "public")));

function transaction(work) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function record(requestId, action, actor) {
  const insert = db.prepare("INSERT INTO events (request_id, action, actor, at) VALUES (?, ?, ?, ?)");
  insert.run(requestId, action, actor, Date.now());
}

function positiveInteger(value) {
  if (typeof value !== "number" && typeof value !== "string") {
    return null;
  }
  if (typeof value === "string" && !/^\s*\d+\s*$/.test(value)) {
    return null;
  }
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= 1000000 ? number : null;
}

function text(value, max) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

const stations = (process.env.STATIONS || "RUH,JED,DMM").split(",").map((name) => name.trim());
const usable = "status = 'Available' AND (expires_at IS NULL OR expires_at > ?)";

function availableAt(partId, station) {
  const stock = db.prepare(`SELECT COALESCE(SUM(quantity), 0) AS total FROM lots WHERE part_id = ? AND station = ? AND ${usable}`).get(partId, station, Date.now());
  const held = db.prepare("SELECT COALESCE(SUM(quantity), 0) AS total FROM requests WHERE part_id = ? AND station = ? AND status = 'Approved'").get(partId, station);
  return stock.total - held.total;
}

function otherStations(partId, station) {
  const found = stations.filter((name) => name !== station).map((name) => name + ": " + Math.max(0, availableAt(partId, name)));
  return "Other stations - " + found.join(", ");
}

function inStation(req, station) {
  return req.user.role === "admin" || req.user.station === station;
}

const loginHits = new Map();

function tooManyLogins(ip) {
  const now = Date.now();
  const hit = loginHits.get(ip);
  if (!hit || hit.reset < now) {
    if (loginHits.size > 5000) {
      for (const [address, entry] of loginHits) {
        if (entry.reset < now) {
          loginHits.delete(address);
        }
      }
    }
    loginHits.set(ip, { count: 1, reset: now + 60000 });
    return false;
  }
  hit.count = hit.count + 1;
  return hit.count > 30;
}

function partRows() {
  const now = Date.now();
  const rows = db.prepare(`
    WITH stock AS (
      SELECT part_id, SUM(quantity) AS on_hand, MIN(CASE WHEN quantity > 0 THEN expires_at END) AS next_expiry
      FROM lots WHERE ${usable} GROUP BY part_id
    ), held AS (
      SELECT part_id, SUM(quantity) AS reserved FROM requests WHERE status = 'Approved' GROUP BY part_id
    ), ordered AS (
      SELECT part_id, SUM(quantity - received) AS on_order FROM purchase_orders WHERE status = 'Open' GROUP BY part_id
    ), used AS (
      SELECT lots.part_id, SUM(issues.quantity) AS used_90 FROM issues JOIN lots ON lots.id = issues.lot_id WHERE issues.at > ? GROUP BY lots.part_id
    )
    SELECT parts.*,
      COALESCE(stock.on_hand, 0) AS on_hand,
      COALESCE(held.reserved, 0) AS reserved,
      COALESCE(ordered.on_order, 0) AS on_order,
      stock.next_expiry,
      COALESCE(used.used_90, 0) AS used_90
    FROM parts
    LEFT JOIN stock ON stock.part_id = parts.id
    LEFT JOIN held ON held.part_id = parts.id
    LEFT JOIN ordered ON ordered.part_id = parts.id
    LEFT JOIN used ON used.part_id = parts.id
    ORDER BY parts.number
  `).all(now, now - 90 * DAY);
  return rows.map((row) => ({ ...row, available: row.on_hand - row.reserved }));
}

function reorderList(rows = partRows()) {
  return rows.map((part) => {
    const daily = part.used_90 / 90;
    const point = Math.max(part.minimum, Math.ceil(daily * part.lead_days * 1.5));
    const position = part.available + part.on_order;
    return { id: part.id, number: part.number, name: part.name, supplier: part.supplier, available: part.available, onOrder: part.on_order, point, quantity: point * 2 - position, cost: (point * 2 - position) * part.unit_cost, position };
  }).filter((item) => item.position <= item.point && item.quantity > 0).sort((a, b) => a.available - b.available);
}

app.post("/api/login", (req, res) => {
  if (tooManyLogins(req.ip)) {
    return res.status(429).json({ error: "Too many attempts. Try again in a minute." });
  }
  const username = text(req.body?.username, 40);
  const password = text(req.body?.password, 200);
  if (!username || !password) {
    return res.status(400).json({ error: "Username and password are required" });
  }
  const session = login(username, password);
  try {
    db.prepare("INSERT INTO audit_log (actor, action, ip, at) VALUES (?, ?, ?, ?)").run(username, session?.locked ? "LOGIN LOCKED" : session ? "LOGIN" : "LOGIN FAILED", req.ip || "-", Date.now());
  } catch (error) {
    console.error("Audit failed", error.message);
  }
  if (session?.locked) {
    return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
  }
  if (!session) {
    return res.status(401).json({ error: "Wrong username or password" });
  }
  res.json(session);
});

app.post("/api/change-password", requireSession, (req, res) => {
  const problem = changePassword(req.user.username, text(req.body?.current, 200), text(req.body?.next, 200));
  if (problem) {
    return res.status(400).json({ error: problem });
  }
  res.json({ ok: true });
});

app.post("/api/logout", requireSession, (req, res) => {
  logout(req);
  res.json({ ok: true });
});

app.get("/api/parts", requireUser, (req, res) => {
  res.json(partRows());
});

function present(row) {
  const deadline = row.opened_at + limits[row.priority] * HOUR;
  const open = row.status === "Submitted" || row.status === "Approved";
  return { ...row, deadline, overdue: open && deadline < Date.now() };
}

app.get("/api/requests", requireUser, (req, res) => {
  const where = [];
  const values = [];
  if (req.query.status) {
    where.push("requests.status = ?");
    values.push(String(req.query.status));
  }
  if (req.query.priority) {
    where.push("requests.priority = ?");
    values.push(String(req.query.priority));
  }
  if (req.query.q) {
    const term = "%" + String(req.query.q) + "%";
    where.push("(parts.number LIKE ? OR parts.name LIKE ? OR requests.work_order LIKE ? OR requests.aircraft LIKE ?)");
    values.push(term, term, term, term);
  }
  const filter = where.length ? "WHERE " + where.join(" AND ") : "";
  const rows = db.prepare(`
    SELECT requests.*, parts.number, parts.name, users.full_name AS requester
    FROM requests
    JOIN parts ON parts.id = requests.part_id
    JOIN users ON users.username = requests.requested_by
    ${filter}
    ORDER BY CASE WHEN requests.status IN ('Submitted', 'Approved') THEN 0 ELSE 1 END,
      CASE requests.priority WHEN 'AOG' THEN 0 WHEN 'Urgent' THEN 1 ELSE 2 END,
      CASE WHEN requests.status IN ('Submitted', 'Approved') THEN requests.opened_at END,
      requests.opened_at DESC LIMIT 300
  `).all(...values);
  res.json(rows.map(present));
});

app.post("/api/requests", requireUser, (req, res) => {
  if (!stations.includes(req.user.station)) {
    return res.status(403).json({ error: "Requests must come from a station account" });
  }
  const partId = positiveInteger(req.body?.partId);
  const quantity = positiveInteger(req.body?.quantity);
  const priority = req.body?.priority;
  const workOrder = text(req.body?.workOrder, 30);
  const aircraft = text(req.body?.aircraft, 20);
  const note = text(req.body?.note, 300);
  if (!partId || !quantity || !Object.hasOwn(limits, priority) || !workOrder || !aircraft || !note) {
    return res.status(400).json({ error: "Check the part, quantity, priority, work order, aircraft and reason" });
  }
  if (!db.prepare("SELECT id FROM parts WHERE id = ?").get(partId)) {
    return res.status(404).json({ error: "Part not found" });
  }
  const id = transaction(() => {
    const insert = db.prepare(`INSERT INTO requests (part_id, quantity, priority, work_order, aircraft, station, note, requested_by, opened_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const result = insert.run(partId, quantity, priority, workOrder, aircraft, req.user.station, note, req.user.username, Date.now());
    const newId = Number(result.lastInsertRowid);
    record(newId, "Submitted", req.user.fullName);
    return newId;
  });
  res.status(201).json({ id });
});

function findRequest(id) {
  return db.prepare("SELECT * FROM requests WHERE id = ?").get(positiveInteger(id) ?? 0);
}

function issueFromLots(item, actor) {
  const now = Date.now();
  const lots = db.prepare(`SELECT * FROM lots WHERE part_id = ? AND station = ? AND quantity > 0 AND ${usable}
    ORDER BY expires_at IS NULL, expires_at, received_at`).all(item.part_id, item.station, now);
  if (lots.reduce((sum, lot) => sum + lot.quantity, 0) < item.quantity) {
    return false;
  }
  let left = item.quantity;
  for (const lot of lots) {
    if (left === 0) {
      break;
    }
    const take = Math.min(left, lot.quantity);
    db.prepare("UPDATE lots SET quantity = quantity - ? WHERE id = ?").run(take, lot.id);
    db.prepare("INSERT INTO issues (request_id, lot_id, quantity, at) VALUES (?, ?, ?, ?)").run(item.id, lot.id, take, now);
    moveStock(item.part_id, -take, item.work_order + " / " + lot.lot_number, actor);
    left = left - take;
  }
  return true;
}

function moveStock(partId, change, reference, actor) {
  db.prepare("INSERT INTO movements (part_id, change, reference, actor, at) VALUES (?, ?, ?, ?, ?)").run(partId, change, reference, actor, Date.now());
}

app.post("/api/requests/:id/advance", requireUser, (req, res) => {
  const item = findRequest(req.params.id);
  if (!item) {
    return res.status(404).json({ error: "Request not found" });
  }
  const step = flow[item.status];
  if (!step) {
    return res.status(409).json({ error: "This request is already closed" });
  }
  if (req.user.role !== step.role) {
    return res.status(403).json({ error: "Only a " + step.role + " can do this step" });
  }
  if (item.requested_by === req.user.username) {
    return res.status(403).json({ error: "You cannot process your own request" });
  }
  if (step.next === "Issued" && !inStation(req, item.station)) {
    return res.status(403).json({ error: "This request belongs to station " + item.station });
  }
  if (step.next === "Approved") {
    const free = availableAt(item.part_id, item.station);
    if (free < item.quantity) {
      return res.status(409).json({ error: "Only " + Math.max(0, free) + " free at " + item.station + ". " + otherStations(item.part_id, item.station) + features.alternatesNote(item.part_id, item.station) });
    }
  }
  const moved = transaction(() => {
    if (step.next === "Issued" && !issueFromLots(item, req.user.fullName)) {
      return false;
    }
    db.prepare("UPDATE requests SET status = ? WHERE id = ?").run(step.next, item.id);
    record(item.id, step.next, req.user.fullName);
    return true;
  });
  if (!moved) {
    return res.status(409).json({ error: "Not enough valid stock at " + item.station });
  }
  res.json({ status: step.next });
});

app.post("/api/requests/:id/reject", requireUser, requireRole("supervisor"), (req, res) => {
  const item = findRequest(req.params.id);
  const reason = text(req.body?.reason, 200);
  if (!item || item.status !== "Submitted") {
    return res.status(409).json({ error: "Only submitted requests can be rejected" });
  }
  if (item.requested_by === req.user.username) {
    return res.status(403).json({ error: "You cannot process your own request" });
  }
  if (!reason) {
    return res.status(400).json({ error: "A reason is required" });
  }
  transaction(() => {
    db.prepare("UPDATE requests SET status = 'Rejected' WHERE id = ?").run(item.id);
    record(item.id, "Rejected: " + reason, req.user.fullName);
  });
  res.json({ status: "Rejected" });
});

const poNumber = (id) => "PO-" + (88000 + id);

app.get("/api/reorder", requireUser, (req, res) => {
  res.json(reorderList());
});

app.get("/api/purchase-orders", requireUser, (req, res) => {
  const rows = db.prepare(`SELECT purchase_orders.*, parts.number, parts.name, parts.supplier
    FROM purchase_orders JOIN parts ON parts.id = part_id
    ORDER BY status = 'Closed', CASE WHEN status = 'Closed' THEN -received_at ELSE expected_at END LIMIT 1000`).all();
  res.json(rows.map((row) => ({ ...row, po: poNumber(row.id), late: row.status === "Open" && row.expected_at < Date.now() })));
});

app.post("/api/purchase-orders", requireUser, requireRole("supervisor"), (req, res) => {
  const partId = positiveInteger(req.body?.partId);
  const quantity = positiveInteger(req.body?.quantity);
  const part = partId && db.prepare("SELECT * FROM parts WHERE id = ?").get(partId);
  if (!part || !quantity) {
    return res.status(400).json({ error: "Check the part and quantity" });
  }
  const now = Date.now();
  const insert = db.prepare("INSERT INTO purchase_orders (part_id, quantity, created_by, ordered_at, expected_at) VALUES (?, ?, ?, ?, ?)");
  const result = insert.run(partId, quantity, req.user.fullName, now, now + part.lead_days * DAY);
  res.status(201).json({ po: poNumber(Number(result.lastInsertRowid)) });
});

app.post("/api/purchase-orders/:id/receive", requireUser, requireRole("storekeeper"), (req, res) => {
  const order = db.prepare("SELECT * FROM purchase_orders WHERE id = ?").get(positiveInteger(req.params.id) ?? 0);
  const quantity = positiveInteger(req.body?.quantity);
  const lotNumber = text(req.body?.lotNumber, 30);
  const certificate = text(req.body?.certificate, 60);
  const bin = text(req.body?.bin, 20);
  const station = req.body?.station;
  const days = req.body?.expiresInDays ? positiveInteger(req.body.expiresInDays) : null;
  if (!order || order.status !== "Open") {
    return res.status(409).json({ error: "This purchase order is not open" });
  }
  if (!quantity || !lotNumber || !certificate || !bin || !stations.includes(station)) {
    return res.status(400).json({ error: "Quantity, lot, certificate, station and bin are required" });
  }
  if (req.body?.expiresInDays && !days) {
    return res.status(400).json({ error: "Check the shelf life days" });
  }
  if (!inStation(req, station)) {
    return res.status(403).json({ error: "You can only receive at your station" });
  }
  const remaining = order.quantity - order.received;
  if (quantity > remaining) {
    return res.status(409).json({ error: "Only " + remaining + " remaining on this order" });
  }
  const now = Date.now();
  transaction(() => {
    db.prepare("INSERT INTO lots (part_id, lot_number, certificate, station, bin, quantity, received_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(order.part_id, lotNumber, certificate, station, bin, quantity, now, days ? now + days * DAY : null);
    const done = quantity === remaining;
    db.prepare("UPDATE purchase_orders SET received = received + ?, status = ?, received_at = ? WHERE id = ?").run(quantity, done ? "Closed" : "Open", done ? now : null, order.id);
    moveStock(order.part_id, quantity, poNumber(order.id) + " / " + lotNumber, req.user.fullName);
  });
  res.json({ received: quantity, closed: quantity === remaining });
});

app.get("/api/parts/:id/movements", requireUser, (req, res) => {
  const query = db.prepare("SELECT change, reference, actor, at FROM movements WHERE part_id = ? ORDER BY id DESC");
  res.json(query.all(positiveInteger(req.params.id) ?? 0));
});

function findLot(id) {
  return db.prepare("SELECT * FROM lots WHERE id = ?").get(positiveInteger(id) ?? 0);
}

app.get("/api/lots", requireUser, (req, res) => {
  const term = "%" + String(req.query.q || "") + "%";
  const rows = db.prepare(`SELECT lots.*, parts.number, parts.name FROM lots JOIN parts ON parts.id = part_id
    WHERE quantity > 0 AND (parts.number LIKE ? OR parts.name LIKE ? OR lot_number LIKE ?)
    ORDER BY expires_at IS NULL, expires_at LIMIT 200`).all(term, term, term);
  res.json(rows.map((lot) => ({ ...lot, expired: lot.expires_at !== null && lot.expires_at <= Date.now() })));
});

app.post("/api/lots/:id/hold", requireUser, requireRole("storekeeper"), (req, res) => {
  const lot = findLot(req.params.id);
  const reason = text(req.body?.reason, 200);
  if (!lot || !reason) {
    return res.status(400).json({ error: "Check the lot and reason" });
  }
  if (lot.status !== "Available") {
    return res.status(409).json({ error: "Only available lots can be held" });
  }
  db.prepare("UPDATE lots SET status = 'Quarantine', hold_reason = ? WHERE id = ?").run(reason, lot.id);
  res.json({ status: "Quarantine" });
});

app.post("/api/lots/:id/release", requireUser, requireRole("supervisor"), (req, res) => {
  const lot = findLot(req.params.id);
  if (!lot) {
    return res.status(404).json({ error: "Lot not found" });
  }
  if (!inStation(req, lot.station)) {
    return res.status(403).json({ error: "This lot belongs to station " + lot.station });
  }
  if (lot.status !== "Quarantine") {
    return res.status(409).json({ error: "Only lots on hold can be released" });
  }
  if (features.openSuspect(lot.part_id, lot.lot_number)) {
    return res.status(409).json({ error: "This lot has an open suspect report. Close the report first." });
  }
  db.prepare("UPDATE lots SET status = 'Available', hold_reason = NULL WHERE id = ?").run(lot.id);
  res.json({ status: "Available" });
});

app.post("/api/lots/:id/transfer", requireUser, requireRole("storekeeper"), (req, res) => {
  const lot = findLot(req.params.id);
  const quantity = positiveInteger(req.body?.quantity);
  const station = req.body?.station;
  const bin = text(req.body?.bin, 20) || "INBOUND";
  if (!lot || !quantity || !stations.includes(station) || station === lot.station) {
    return res.status(400).json({ error: "Check the lot, quantity and destination" });
  }
  if (lot.status !== "Available" || (lot.expires_at !== null && lot.expires_at <= Date.now())) {
    return res.status(409).json({ error: "Only valid, available lots can be transferred" });
  }
  if (quantity > lot.quantity || quantity > availableAt(lot.part_id, lot.station)) {
    return res.status(409).json({ error: "That quantity is not free to move" });
  }
  if (!inStation(req, lot.station)) {
    return res.status(403).json({ error: "This lot belongs to station " + lot.station });
  }
  const reference = "TRANSFER " + lot.station + " to " + station + " / " + lot.lot_number;
  transaction(() => {
    db.prepare("UPDATE lots SET quantity = quantity - ? WHERE id = ?").run(quantity, lot.id);
    db.prepare("INSERT INTO lots (part_id, lot_number, certificate, station, bin, quantity, received_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(lot.part_id, lot.lot_number, lot.certificate, station, bin, quantity, lot.received_at, lot.expires_at);
    moveStock(lot.part_id, -quantity, reference, req.user.fullName);
    moveStock(lot.part_id, quantity, reference, req.user.fullName);
  });
  res.json({ moved: quantity, station });
});

app.post("/api/lots/:id/count", requireUser, requireRole("storekeeper"), (req, res) => {
  const lot = findLot(req.params.id);
  const rawCount = req.body?.counted;
  const counted = typeof rawCount === "number" || (typeof rawCount === "string" && /^\s*\d+\s*$/.test(rawCount)) ? Number(rawCount) : NaN;
  if (!lot || !Number.isInteger(counted) || counted < 0 || counted > 1000000) {
    return res.status(400).json({ error: "Check the counted quantity" });
  }
  if (!inStation(req, lot.station)) {
    return res.status(403).json({ error: "This lot belongs to station " + lot.station });
  }
  const difference = counted - lot.quantity;
  transaction(() => {
    db.prepare("UPDATE lots SET quantity = ? WHERE id = ?").run(counted, lot.id);
    if (difference !== 0) {
      moveStock(lot.part_id, difference, "CYCLE COUNT / " + lot.lot_number, req.user.fullName);
    }
  });
  res.json({ counted, difference });
});

app.get("/api/trace/:lot", requireUser, (req, res) => {
  const rows = db.prepare(`SELECT lots.lot_number, parts.number, requests.work_order, requests.aircraft, requests.station, issues.quantity, issues.at
    FROM issues JOIN lots ON lots.id = issues.lot_id JOIN parts ON parts.id = lots.part_id JOIN requests ON requests.id = issues.request_id
    WHERE lots.lot_number = ? ORDER BY issues.at DESC`).all(req.params.lot);
  res.json(rows);
});

app.get("/api/stats", requireUser, (req, res) => {
  const rows = db.prepare("SELECT id, priority, status, opened_at FROM requests WHERE status IN ('Submitted', 'Approved')").all().map(present);
  const open = rows;
  const issuedTotal = db.prepare("SELECT COUNT(*) AS total FROM requests WHERE status = 'Issued'").get().total;
  const parts = partRows();
  const expiring = db.prepare(`SELECT COUNT(*) AS total FROM lots WHERE quantity > 0 AND status = 'Available' AND expires_at IS NOT NULL AND expires_at < ?`).get(Date.now() + 90 * DAY);
  res.json({
    open: open.length,
    overdue: rows.filter((row) => row.overdue).length,
    aog: open.filter((row) => row.priority === "AOG").length,
    issued: issuedTotal,
    lowStock: parts.filter((part) => part.available <= part.minimum).length,
    expiring: expiring.total,
    reorder: reorderList(parts).length,
    stockValue: parts.reduce((sum, part) => sum + part.on_hand * part.unit_cost, 0)
  });
});

app.get("/api/reports", requireUser, (req, res) => {
  const since = Date.now() - 90 * DAY;
  const closed = db.prepare(`SELECT requests.priority, requests.opened_at, events.at AS issued_at FROM requests
    JOIN events ON events.request_id = requests.id AND events.action = 'Issued' WHERE requests.opened_at > ?`).all(since);
  const sla = Object.keys(limits).map((priority) => {
    const group = closed.filter((row) => row.priority === priority);
    const hours = group.map((row) => (row.issued_at - row.opened_at) / HOUR);
    const within = hours.filter((value) => value <= limits[priority]).length;
    const total = group.length;
    return { priority, total, withinSla: total ? Math.round(within / total * 100) : null, averageHours: total ? Math.round(hours.reduce((a, b) => a + b, 0) / total * 10) / 10 : null };
  });
  const stationLoad = db.prepare(`SELECT station, COUNT(*) AS open FROM requests WHERE status IN ('Submitted', 'Approved') GROUP BY station ORDER BY open DESC`).all();
  const suppliers = db.prepare(`SELECT supplier, COUNT(*) AS orders, SUM(purchase_orders.received_at <= expected_at) AS onTime
    FROM purchase_orders JOIN parts ON parts.id = part_id WHERE status = 'Closed' GROUP BY supplier ORDER BY supplier`).all();
  const topParts = db.prepare(`SELECT parts.number, parts.name, SUM(issues.quantity) AS used, SUM(issues.quantity * unit_cost) AS value
    FROM issues JOIN lots ON lots.id = issues.lot_id JOIN parts ON parts.id = lots.part_id WHERE issues.at > ?
    GROUP BY parts.id ORDER BY value DESC LIMIT 8`).all(since);
  res.json({ sla, stationLoad, suppliers: suppliers.map((row) => ({ ...row, onTimeRate: Math.round(row.onTime / row.orders * 100) })), topParts });
});

app.get("/api/requests/:id/events", requireUser, (req, res) => {
  const query = db.prepare("SELECT action, actor, at FROM events WHERE request_id = ? ORDER BY at");
  res.json(query.all(positiveInteger(req.params.id) ?? 0));
});

function csvCell(value) {
  const safe = String(value).replace(/^\s*[=+\-@\t\r]/, "'$&");
  return '"' + safe.replaceAll('"', '""') + '"';
}

app.get("/api/export.csv", requireUser, requireRole("supervisor", "storekeeper", "admin"), (req, res) => {
  const rows = db.prepare(`SELECT requests.id, work_order, aircraft, station, parts.number, quantity, priority, status, requested_by
    FROM requests JOIN parts ON parts.id = requests.part_id ORDER BY requests.id`).all();
  const lines = rows.map((row) => Object.values(row).map(csvCell).join(","));
  res.type("text/csv").send("id,work_order,aircraft,station,part,quantity,priority,status,requested_by\n" + lines.join("\n"));
});

const admin = requireRole("admin");
const roles = ["technician", "supervisor", "storekeeper", "admin"];

app.get("/api/health", (req, res) => {
  db.prepare("SELECT 1").get();
  res.json({ status: "ok" });
});

app.get("/api/admin/users", requireUser, admin, (req, res) => {
  res.json(db.prepare("SELECT username, full_name, role, station, active, must_change FROM users ORDER BY username").all());
});

app.post("/api/admin/users", requireUser, admin, (req, res) => {
  const username = text(req.body?.username, 40).toLowerCase();
  const fullName = text(req.body?.fullName, 80);
  const password = text(req.body?.password, 200);
  const { role, station } = req.body ?? {};
  const validStation = stations.includes(station) || (role === "admin" && station === "ALL");
  if (!/^[a-z0-9._-]{3,40}$/.test(username) || !fullName || !roles.includes(role) || !validStation || password.length < 12) {
    return res.status(400).json({ error: "Check the username, name, role, station and a 12 character password" });
  }
  if (db.prepare("SELECT 1 FROM users WHERE username = ?").get(username)) {
    return res.status(409).json({ error: "That username already exists" });
  }
  db.prepare("INSERT INTO users (username, password, full_name, role, station, must_change) VALUES (?, ?, ?, ?, ?, 1)").run(username, hashPassword(password), fullName, role, station);
  res.status(201).json({ username });
});

app.post("/api/admin/users/:username/active", requireUser, admin, (req, res) => {
  if (req.params.username === req.user.username) {
    return res.status(409).json({ error: "You cannot change your own account" });
  }
  const active = req.body?.active === true ? 1 : 0;
  const result = db.prepare("UPDATE users SET active = ? WHERE username = ?").run(active, req.params.username);
  if (result.changes === 0) {
    return res.status(404).json({ error: "User not found" });
  }
  db.prepare("DELETE FROM sessions WHERE username = ?").run(req.params.username);
  res.json({ active: active === 1 });
});

app.post("/api/admin/users/:username/password", requireUser, admin, (req, res) => {
  const password = text(req.body?.password, 200);
  if (password.length < 12 || !db.prepare("SELECT 1 FROM users WHERE username = ?").get(req.params.username)) {
    return res.status(400).json({ error: "Check the user and a 12 character password" });
  }
  setPassword(req.params.username, password, 1);
  res.json({ ok: true });
});

app.post("/api/admin/parts", requireUser, admin, (req, res) => {
  const body = req.body ?? {};
  const number = text(body.number, 40);
  const values = [text(body.name, 120), text(body.ata, 10), text(body.unit, 10), text(body.condition, 30)];
  const minimum = Number(body.minimum);
  const unitCost = positiveInteger(body.unitCost);
  const supplier = text(body.supplier, 80);
  const leadDays = positiveInteger(body.leadDays);
  if (!number || values.includes("") || !Number.isInteger(minimum) || minimum < 0 || !unitCost || !supplier || !leadDays) {
    return res.status(400).json({ error: "All part fields are required" });
  }
  if (db.prepare("SELECT 1 FROM parts WHERE number = ?").get(number)) {
    return res.status(409).json({ error: "That part number already exists" });
  }
  const result = db.prepare("INSERT INTO parts (number, name, ata, unit, condition, minimum, unit_cost, supplier, lead_days) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(number, ...values, minimum, unitCost, supplier, leadDays);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.post("/api/admin/opening-lots", requireUser, admin, (req, res) => {
  const body = req.body ?? {};
  const partId = positiveInteger(body.partId);
  const quantity = positiveInteger(body.quantity);
  const lotNumber = text(body.lotNumber, 30);
  const certificate = text(body.certificate, 60);
  const bin = text(body.bin, 20);
  const days = body.expiresInDays ? positiveInteger(body.expiresInDays) : null;
  if (!partId || !quantity || !lotNumber || !certificate || !bin || !stations.includes(body.station) || (body.expiresInDays && !days)) {
    return res.status(400).json({ error: "Part, quantity, lot, certificate, station and bin are required" });
  }
  if (!db.prepare("SELECT 1 FROM parts WHERE id = ?").get(partId)) {
    return res.status(404).json({ error: "Part not found" });
  }
  const now = Date.now();
  transaction(() => {
    db.prepare("INSERT INTO lots (part_id, lot_number, certificate, station, bin, quantity, received_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(partId, lotNumber, certificate, body.station, bin, quantity, now, days ? now + days * DAY : null);
    moveStock(partId, quantity, "OPENING BALANCE / " + lotNumber, req.user.fullName);
  });
  res.status(201).json({ ok: true });
});

app.get("/api/audit", requireUser, requireRole("admin", "supervisor"), (req, res) => {
  res.json(db.prepare("SELECT actor, action, ip, at FROM audit_log ORDER BY id DESC LIMIT 200").all());
});

const backupDir = path.join(process.env.DATA_DIR || __dirname, "backups");

function backup() {
  fs.mkdirSync(backupDir, { recursive: true });
  const name = "parts-desk-" + new Date().toISOString().replace(/[:.]/g, "-") + ".db";
  db.prepare("VACUUM INTO ?").run(path.join(backupDir, name));
  const files = fs.readdirSync(backupDir).filter((file) => file.endsWith(".db")).sort();
  files.slice(0, -14).forEach((file) => fs.rmSync(path.join(backupDir, file)));
  return name;
}

setInterval(() => {
  try {
    console.log("Backup created", backup());
  } catch (error) {
    console.error("Backup failed", error.message);
  }
}, 24 * HOUR).unref();

app.post("/api/admin/backup", requireUser, admin, (req, res) => {
  res.status(201).json({ file: backup() });
});

features.install(app, { transaction, positiveInteger, text, stations, availableAt, inStation, moveStock, record });

app.use("/api", (req, res) => {
  res.status(404).json({ error: "Not found" });
});

app.use((error, req, res, next) => {
  const code = error.status >= 400 && error.status < 500 ? error.status : 500;
  if (code === 500) {
    console.error(error);
  }
  res.status(code).json({ error: code === 500 ? "Something went wrong" : "Invalid request" });
});

const port = Number(process.env.PORT) || 4000;
const host = process.env.HOST || "127.0.0.1";
const server = app.listen(port, host, () => {
  console.log("Parts Desk running on http://" + host + ":" + port);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
