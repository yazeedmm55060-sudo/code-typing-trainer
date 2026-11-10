// Sustainment Desk: customer equipment, work orders, preventive maintenance, tool calibration,
// technician authorisations and readiness figures. Built for AS9110 style rules:
// calibrated tools only, authorised people only, quality release by a second person, everything recorded.
const { db } = require("./db");
const { requireUser, requireRole } = require("./auth");

const HOUR = 3600000;
const DAY = 24 * HOUR;
const TARGET_HOURS = { Critical: 24, High: 72, Routine: 240 };
const ASSET_STATUS = ["Operational", "Degraded", "Down"];
const OPEN = ["Open", "In work", "Awaiting parts", "Awaiting QA"];
const QA_SCOPE = "QA inspector";

db.exec(`
  CREATE TABLE IF NOT EXISTS mx_assets (
    id INTEGER PRIMARY KEY,
    tag TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    customer TEXT NOT NULL,
    site TEXT NOT NULL,
    station TEXT NOT NULL,
    serial TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Operational',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mx_status_log (
    id INTEGER PRIMARY KEY,
    asset_id INTEGER NOT NULL REFERENCES mx_assets(id),
    status TEXT NOT NULL,
    note TEXT NOT NULL,
    actor TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mx_work_orders (
    id INTEGER PRIMARY KEY,
    asset_id INTEGER NOT NULL REFERENCES mx_assets(id),
    kind TEXT NOT NULL,
    priority TEXT NOT NULL,
    fault TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open',
    opened_by TEXT NOT NULL,
    opened_at INTEGER NOT NULL,
    target_at INTEGER NOT NULL,
    assigned_to TEXT,
    findings TEXT,
    action_taken TEXT,
    submitted_by TEXT,
    qa_by TEXT,
    closed_at INTEGER,
    release_number TEXT
  );
  CREATE TABLE IF NOT EXISTS mx_events (
    id INTEGER PRIMARY KEY,
    work_order_id INTEGER NOT NULL REFERENCES mx_work_orders(id),
    action TEXT NOT NULL,
    actor TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mx_tools (
    id INTEGER PRIMARY KEY,
    tag TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    serial TEXT NOT NULL,
    station TEXT NOT NULL,
    interval_days INTEGER NOT NULL,
    cal_due_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'In service'
  );
  CREATE TABLE IF NOT EXISTS mx_calibrations (
    id INTEGER PRIMARY KEY,
    tool_id INTEGER NOT NULL REFERENCES mx_tools(id),
    certificate TEXT NOT NULL,
    actor TEXT NOT NULL,
    at INTEGER NOT NULL,
    due_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mx_tool_use (
    id INTEGER PRIMARY KEY,
    tool_id INTEGER NOT NULL REFERENCES mx_tools(id),
    work_order_id INTEGER REFERENCES mx_work_orders(id),
    pm_record_id INTEGER,
    username TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mx_pm_plans (
    id INTEGER PRIMARY KEY,
    asset_id INTEGER NOT NULL REFERENCES mx_assets(id),
    task TEXT NOT NULL,
    interval_days INTEGER NOT NULL,
    last_done_at INTEGER,
    next_due_at INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS mx_pm_records (
    id INTEGER PRIMARY KEY,
    plan_id INTEGER NOT NULL REFERENCES mx_pm_plans(id),
    findings TEXT NOT NULL,
    done_by TEXT NOT NULL,
    at INTEGER NOT NULL,
    was_due_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mx_authorizations (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL REFERENCES users(username),
    scope TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    granted_by TEXT NOT NULL,
    granted_at INTEGER NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_mx_log_asset ON mx_status_log(asset_id, at);
  CREATE INDEX IF NOT EXISTS idx_mx_wo_status ON mx_work_orders(status);
  CREATE INDEX IF NOT EXISTS idx_mx_wo_asset ON mx_work_orders(asset_id);
  CREATE INDEX IF NOT EXISTS idx_mx_events_wo ON mx_events(work_order_id);
  CREATE INDEX IF NOT EXISTS idx_mx_auth_user ON mx_authorizations(username, scope);
`);

const woNumber = (id) => "MWO-" + (70000 + id);
const releaseNumber = (id) => "CRS-" + (30000 + id);

function authorized(username, scope, now = Date.now()) {
  return Boolean(db.prepare("SELECT 1 FROM mx_authorizations WHERE username = ? AND scope = ? AND revoked = 0 AND expires_at > ?").get(username, scope, now));
}

// Share of the last `days` days each asset was not Down, from its status history.
function availability(days = 30, now = Date.now()) {
  const start = now - days * DAY;
  const assets = db.prepare("SELECT id, created_at FROM mx_assets").all();
  const logs = db.prepare("SELECT asset_id, status, at FROM mx_status_log ORDER BY asset_id, at, id").all();
  const byAsset = new Map(assets.map((asset) => [asset.id, []]));
  for (const row of logs) {
    byAsset.get(row.asset_id)?.push(row);
  }
  const result = {};
  for (const asset of assets) {
    const from = Math.max(start, asset.created_at);
    if (from >= now) {
      result[asset.id] = 100;
      continue;
    }
    let status = "Operational";
    let at = from;
    let down = 0;
    for (const row of byAsset.get(asset.id)) {
      if (row.at <= from) {
        status = row.status;
        continue;
      }
      if (row.at > now) {
        break;
      }
      if (status === "Down") {
        down = down + (row.at - at);
      }
      status = row.status;
      at = row.at;
    }
    if (status === "Down") {
      down = down + (now - at);
    }
    result[asset.id] = Math.round((1 - down / (now - from)) * 1000) / 10;
  }
  return result;
}

function install(app, core) {
  const { transaction, positiveInteger, text, stations, inStation } = core;
  const admin = requireRole("admin");
  const findAsset = (id) => db.prepare("SELECT * FROM mx_assets WHERE id = ?").get(positiveInteger(id) ?? 0);
  const findOrder = (id) => db.prepare("SELECT * FROM mx_work_orders WHERE id = ?").get(positiveInteger(id) ?? 0);
  const event = (orderId, action, actor) => db.prepare("INSERT INTO mx_events (work_order_id, action, actor, at) VALUES (?, ?, ?, ?)").run(orderId, action, actor, Date.now());
  const logStatus = (assetId, status, note, actor) => {
    db.prepare("UPDATE mx_assets SET status = ? WHERE id = ?").run(status, assetId);
    db.prepare("INSERT INTO mx_status_log (asset_id, status, note, actor, at) VALUES (?, ?, ?, ?, ?)").run(assetId, status, note, actor, Date.now());
  };

  // Tools must exist, be in service and calibrated. Returns { ids } or { error }.
  function checkTools(value) {
    const list = Array.isArray(value) ? value : [];
    const ids = [...new Set(list.map(positiveInteger))];
    if (ids.length === 0 || ids.includes(null) || ids.length > 20) {
      return { error: "Choose the measuring tools you used" };
    }
    const now = Date.now();
    for (const id of ids) {
      const tool = db.prepare("SELECT * FROM mx_tools WHERE id = ?").get(id);
      if (!tool) {
        return { error: "Tool not found" };
      }
      if (tool.status !== "In service" || tool.cal_due_at <= now) {
        return { error: "Tool " + tool.tag + " is out of calibration and cannot be used" };
      }
    }
    return { ids };
  }
  const recordTools = (ids, username, orderId, pmRecordId) => {
    for (const id of ids) {
      db.prepare("INSERT INTO mx_tool_use (tool_id, work_order_id, pm_record_id, username, at) VALUES (?, ?, ?, ?, ?)").run(id, orderId, pmRecordId, username, Date.now());
    }
  };

  // ---------- readiness ----------
  app.get("/api/mx/summary", requireUser, (req, res) => {
    const now = Date.now();
    const avail = availability(30, now);
    const assets = db.prepare("SELECT id, customer, status FROM mx_assets").all();
    const customers = new Map();
    for (const asset of assets) {
      const entry = customers.get(asset.customer) || { customer: asset.customer, assets: 0, down: 0, degraded: 0, total: 0 };
      entry.assets++;
      entry.down += asset.status === "Down" ? 1 : 0;
      entry.degraded += asset.status === "Degraded" ? 1 : 0;
      entry.total += avail[asset.id];
      customers.set(asset.customer, entry);
    }
    const byCustomer = [...customers.values()].map((entry) => ({ customer: entry.customer, assets: entry.assets, down: entry.down, degraded: entry.degraded, availability: Math.round(entry.total / entry.assets * 10) / 10 }))
      .sort((a, b) => a.availability - b.availability);
    const open = db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(target_at < ?), 0) AS late FROM mx_work_orders WHERE status IN ('Open', 'In work', 'Awaiting parts', 'Awaiting QA')`).get(now);
    const closed = db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(closed_at <= target_at), 0) AS onTime FROM mx_work_orders WHERE status = 'Closed' AND closed_at > ?").get(now - 90 * DAY);
    const pm = db.prepare("SELECT COALESCE(SUM(next_due_at < ?), 0) AS overdue, COALESCE(SUM(next_due_at >= ? AND next_due_at < ?), 0) AS dueSoon FROM mx_pm_plans WHERE active = 1").get(now, now, now + 7 * DAY);
    const tools = db.prepare("SELECT COALESCE(SUM(cal_due_at <= ?), 0) AS expired, COALESCE(SUM(cal_due_at > ? AND cal_due_at < ?), 0) AS dueSoon FROM mx_tools WHERE status = 'In service'").get(now, now, now + 30 * DAY);
    const auths = db.prepare("SELECT COUNT(*) AS total FROM mx_authorizations WHERE revoked = 0 AND expires_at > ? AND expires_at < ?").get(now, now + 30 * DAY);
    const values = Object.values(avail);
    res.json({
      availability: values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length * 10) / 10 : null,
      down: assets.filter((asset) => asset.status === "Down").length,
      openOrders: open.total,
      lateOrders: open.late,
      onTimeRate: closed.total ? Math.round(closed.onTime / closed.total * 100) : null,
      closed90: closed.total,
      pmOverdue: pm.overdue,
      pmDueSoon: pm.dueSoon,
      toolsExpired: tools.expired,
      toolsDueSoon: tools.dueSoon,
      authExpiring: auths.total,
      byCustomer,
      targets: TARGET_HOURS
    });
  });

  // ---------- assets ----------
  app.get("/api/mx/assets", requireUser, (req, res) => {
    const avail = availability();
    const rows = db.prepare(`SELECT mx_assets.*,
        (SELECT COUNT(*) FROM mx_work_orders WHERE asset_id = mx_assets.id AND status IN ('Open', 'In work', 'Awaiting parts', 'Awaiting QA')) AS open_orders,
        (SELECT MIN(next_due_at) FROM mx_pm_plans WHERE asset_id = mx_assets.id AND active = 1) AS next_pm
      FROM mx_assets ORDER BY CASE status WHEN 'Down' THEN 0 WHEN 'Degraded' THEN 1 ELSE 2 END, customer, tag`).all();
    res.json(rows.map((row) => ({ ...row, availability: avail[row.id] })));
  });

  app.get("/api/mx/types", requireUser, (req, res) => {
    res.json(db.prepare("SELECT DISTINCT type FROM mx_assets ORDER BY type").all().map((row) => row.type).concat(QA_SCOPE));
  });

  app.post("/api/admin/mx/assets", requireUser, admin, (req, res) => {
    const body = req.body ?? {};
    const values = { tag: text(body.tag, 30).toUpperCase(), name: text(body.name, 120), type: text(body.type, 60), customer: text(body.customer, 80), site: text(body.site, 80), serial: text(body.serial, 40) };
    if (Object.values(values).includes("") || !stations.includes(body.station)) {
      return res.status(400).json({ error: "Tag, name, type, customer, site, station and serial are required" });
    }
    if (values.type === QA_SCOPE) {
      return res.status(400).json({ error: "Choose another equipment type" });
    }
    if (db.prepare("SELECT 1 FROM mx_assets WHERE tag = ?").get(values.tag)) {
      return res.status(409).json({ error: "That equipment tag already exists" });
    }
    const id = transaction(() => {
      const done = db.prepare("INSERT INTO mx_assets (tag, name, type, customer, site, station, serial, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(values.tag, values.name, values.type, values.customer, values.site, body.station, values.serial, Date.now());
      const newId = Number(done.lastInsertRowid);
      db.prepare("INSERT INTO mx_status_log (asset_id, status, note, actor, at) VALUES (?, 'Operational', 'Registered', ?, ?)").run(newId, req.user.fullName, Date.now());
      return newId;
    });
    res.status(201).json({ id });
  });

  app.post("/api/mx/assets/:id/status", requireUser, requireRole("technician", "supervisor", "admin"), (req, res) => {
    const asset = findAsset(req.params.id);
    const status = req.body?.status;
    const note = text(req.body?.note, 200);
    if (!asset) {
      return res.status(404).json({ error: "Equipment not found" });
    }
    if (!inStation(req, asset.station)) {
      return res.status(403).json({ error: "This equipment belongs to station " + asset.station });
    }
    if (!ASSET_STATUS.includes(status) || !note) {
      return res.status(400).json({ error: "Choose the status and write a note" });
    }
    if (status === asset.status) {
      return res.status(409).json({ error: "The equipment already has this status" });
    }
    transaction(() => logStatus(asset.id, status, note, req.user.fullName));
    res.json({ status });
  });

  app.get("/api/mx/assets/:id/history", requireUser, (req, res) => {
    res.json(db.prepare("SELECT status, note, actor, at FROM mx_status_log WHERE asset_id = ? ORDER BY at DESC, id DESC LIMIT 100").all(positiveInteger(req.params.id) ?? 0));
  });

  // ---------- work orders ----------
  app.get("/api/mx/work-orders", requireUser, (req, res) => {
    const all = req.query.status === "all";
    const rows = db.prepare(`SELECT mx_work_orders.*, mx_assets.tag, mx_assets.name AS asset_name, mx_assets.type, mx_assets.customer, mx_assets.site, mx_assets.station,
        users.full_name AS assigned_name
      FROM mx_work_orders JOIN mx_assets ON mx_assets.id = asset_id LEFT JOIN users ON users.username = assigned_to
      ${all ? "" : "WHERE mx_work_orders.status IN ('Open', 'In work', 'Awaiting parts', 'Awaiting QA')"}
      ORDER BY mx_work_orders.status = 'Closed', CASE priority WHEN 'Critical' THEN 0 WHEN 'High' THEN 1 ELSE 2 END, target_at LIMIT 300`).all();
    const now = Date.now();
    res.json(rows.map((row) => ({ ...row, number: woNumber(row.id), late: OPEN.includes(row.status) ? row.target_at < now : row.closed_at > row.target_at })));
  });

  app.get("/api/mx/work-orders/:id", requireUser, (req, res) => {
    const order = findOrder(req.params.id);
    if (!order) {
      return res.status(404).json({ error: "Work order not found" });
    }
    const number = woNumber(order.id);
    const parts = db.prepare(`SELECT requests.id, parts.number, parts.name, requests.quantity, requests.status, parts.unit_cost,
        COALESCE((SELECT SUM(quantity) FROM issues WHERE request_id = requests.id), 0) AS issued
      FROM requests JOIN parts ON parts.id = requests.part_id WHERE requests.work_order = ? ORDER BY requests.id`).all(number);
    res.json({
      ...order,
      number,
      asset: findAsset(order.asset_id),
      events: db.prepare("SELECT action, actor, at FROM mx_events WHERE work_order_id = ? ORDER BY at, id").all(order.id),
      tools: db.prepare("SELECT mx_tools.tag, mx_tools.name, mx_tool_use.username, mx_tool_use.at FROM mx_tool_use JOIN mx_tools ON mx_tools.id = tool_id WHERE work_order_id = ?").all(order.id),
      parts,
      partsCost: parts.reduce((sum, row) => sum + row.issued * row.unit_cost, 0)
    });
  });

  app.post("/api/mx/work-orders", requireUser, requireRole("technician", "supervisor"), (req, res) => {
    const asset = findAsset(req.body?.assetId);
    const priority = req.body?.priority;
    const kind = req.body?.kind;
    const fault = text(req.body?.fault, 300);
    const assetStatus = req.body?.assetStatus;
    if (!asset) {
      return res.status(404).json({ error: "Equipment not found" });
    }
    if (!inStation(req, asset.station)) {
      return res.status(403).json({ error: "This equipment belongs to station " + asset.station });
    }
    if (!Object.hasOwn(TARGET_HOURS, priority) || !["Field", "Workshop"].includes(kind) || !fault || !ASSET_STATUS.includes(assetStatus)) {
      return res.status(400).json({ error: "Check the equipment, priority, type, equipment status and fault" });
    }
    const now = Date.now();
    const id = transaction(() => {
      const done = db.prepare("INSERT INTO mx_work_orders (asset_id, kind, priority, fault, opened_by, opened_at, target_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(asset.id, kind, priority, fault, req.user.username, now, now + TARGET_HOURS[priority] * HOUR);
      const newId = Number(done.lastInsertRowid);
      event(newId, "Opened: " + fault, req.user.fullName);
      if (assetStatus !== asset.status) {
        logStatus(asset.id, assetStatus, woNumber(newId) + " " + fault, req.user.fullName);
      }
      return newId;
    });
    res.status(201).json({ id, number: woNumber(id) });
  });

  function orderGuard(req, res, statuses) {
    const order = findOrder(req.params.id);
    if (!order) {
      res.status(404).json({ error: "Work order not found" });
      return null;
    }
    const asset = findAsset(order.asset_id);
    if (!inStation(req, asset.station)) {
      res.status(403).json({ error: "This equipment belongs to station " + asset.station });
      return null;
    }
    if (!statuses.includes(order.status)) {
      res.status(409).json({ error: "This step is not possible while the work order is " + order.status });
      return null;
    }
    return { order, asset };
  }

  app.post("/api/mx/work-orders/:id/start", requireUser, requireRole("technician"), (req, res) => {
    const found = orderGuard(req, res, ["Open", "Awaiting parts"]);
    if (!found) {
      return;
    }
    const { order, asset } = found;
    if (order.assigned_to && order.assigned_to !== req.user.username) {
      return res.status(409).json({ error: "Another technician is working on this order" });
    }
    if (!authorized(req.user.username, asset.type)) {
      return res.status(403).json({ error: "You need a valid authorisation for " + asset.type });
    }
    transaction(() => {
      db.prepare("UPDATE mx_work_orders SET status = 'In work', assigned_to = ? WHERE id = ?").run(req.user.username, order.id);
      event(order.id, "Work started", req.user.fullName);
    });
    res.json({ status: "In work" });
  });

  app.post("/api/mx/work-orders/:id/wait-parts", requireUser, requireRole("technician"), (req, res) => {
    const found = orderGuard(req, res, ["In work"]);
    if (!found) {
      return;
    }
    const note = text(req.body?.note, 200);
    if (found.order.assigned_to !== req.user.username) {
      return res.status(403).json({ error: "Only the assigned technician can do this" });
    }
    if (!note) {
      return res.status(400).json({ error: "Write which parts you are waiting for" });
    }
    transaction(() => {
      db.prepare("UPDATE mx_work_orders SET status = 'Awaiting parts' WHERE id = ?").run(found.order.id);
      event(found.order.id, "Waiting for parts: " + note, req.user.fullName);
    });
    res.json({ status: "Awaiting parts" });
  });

  app.post("/api/mx/work-orders/:id/submit", requireUser, requireRole("technician"), (req, res) => {
    const found = orderGuard(req, res, ["In work"]);
    if (!found) {
      return;
    }
    const { order, asset } = found;
    const findings = text(req.body?.findings, 500);
    const action = text(req.body?.action, 500);
    if (order.assigned_to !== req.user.username) {
      return res.status(403).json({ error: "Only the assigned technician can do this" });
    }
    if (!authorized(req.user.username, asset.type)) {
      return res.status(403).json({ error: "You need a valid authorisation for " + asset.type });
    }
    if (!findings || !action) {
      return res.status(400).json({ error: "Write what you found and what you did" });
    }
    const tools = checkTools(req.body?.toolIds);
    if (tools.error) {
      return res.status(400).json({ error: tools.error });
    }
    transaction(() => {
      db.prepare("UPDATE mx_work_orders SET status = 'Awaiting QA', findings = ?, action_taken = ?, submitted_by = ? WHERE id = ?").run(findings, action, req.user.username, order.id);
      recordTools(tools.ids, req.user.username, order.id, null);
      event(order.id, "Sent for quality check", req.user.fullName);
    });
    res.json({ status: "Awaiting QA" });
  });

  app.post("/api/mx/work-orders/:id/qa", requireUser, requireRole("supervisor"), (req, res) => {
    const found = orderGuard(req, res, ["Awaiting QA"]);
    if (!found) {
      return;
    }
    const { order, asset } = found;
    const decision = req.body?.decision;
    const note = text(req.body?.note, 300);
    const assetStatus = req.body?.assetStatus || "Operational";
    if (!authorized(req.user.username, QA_SCOPE)) {
      return res.status(403).json({ error: "You need a valid quality inspector authorisation" });
    }
    if (order.submitted_by === req.user.username || order.assigned_to === req.user.username) {
      return res.status(403).json({ error: "The quality check must be done by someone who did not do the work" });
    }
    if (!["release", "reject"].includes(decision) || !note || !ASSET_STATUS.includes(assetStatus)) {
      return res.status(400).json({ error: "Choose release or reject, the equipment status and write a note" });
    }
    const release = decision === "release" ? releaseNumber(order.id) : null;
    transaction(() => {
      if (release) {
        db.prepare("UPDATE mx_work_orders SET status = 'Closed', qa_by = ?, closed_at = ?, release_number = ? WHERE id = ?").run(req.user.username, Date.now(), release, order.id);
        event(order.id, "Released " + release + ": " + note, req.user.fullName);
        if (asset.status !== assetStatus) {
          logStatus(asset.id, assetStatus, woNumber(order.id) + " released", req.user.fullName);
        }
      } else {
        db.prepare("UPDATE mx_work_orders SET status = 'In work' WHERE id = ?").run(order.id);
        event(order.id, "Returned by quality: " + note, req.user.fullName);
      }
    });
    res.json({ status: release ? "Closed" : "In work", release });
  });

  // ---------- preventive maintenance ----------
  app.get("/api/mx/pm", requireUser, (req, res) => {
    const now = Date.now();
    const rows = db.prepare(`SELECT mx_pm_plans.*, mx_assets.tag, mx_assets.name AS asset_name, mx_assets.type, mx_assets.customer, mx_assets.station
      FROM mx_pm_plans JOIN mx_assets ON mx_assets.id = asset_id WHERE active = 1 ORDER BY next_due_at LIMIT 500`).all();
    res.json(rows.map((row) => ({ ...row, state: row.next_due_at < now ? "Overdue" : row.next_due_at < now + 7 * DAY ? "Due soon" : "Planned" })));
  });

  app.post("/api/admin/mx/pm", requireUser, admin, (req, res) => {
    const asset = findAsset(req.body?.assetId);
    const task = text(req.body?.task, 160);
    const interval = positiveInteger(req.body?.intervalDays);
    const firstDue = req.body?.firstDueDays === undefined || req.body?.firstDueDays === "" ? interval : positiveInteger(req.body.firstDueDays);
    if (!asset || !task || !interval || interval > 3650 || !firstDue || firstDue > 3650) {
      return res.status(400).json({ error: "Check the equipment, task and days" });
    }
    const done = db.prepare("INSERT INTO mx_pm_plans (asset_id, task, interval_days, next_due_at) VALUES (?, ?, ?, ?)").run(asset.id, task, interval, Date.now() + firstDue * DAY);
    res.status(201).json({ id: Number(done.lastInsertRowid) });
  });

  app.post("/api/mx/pm/:id/done", requireUser, requireRole("technician"), (req, res) => {
    const plan = db.prepare("SELECT * FROM mx_pm_plans WHERE id = ? AND active = 1").get(positiveInteger(req.params.id) ?? 0);
    const findings = text(req.body?.findings, 500);
    if (!plan) {
      return res.status(404).json({ error: "Plan not found" });
    }
    const asset = findAsset(plan.asset_id);
    if (!inStation(req, asset.station)) {
      return res.status(403).json({ error: "This equipment belongs to station " + asset.station });
    }
    if (!authorized(req.user.username, asset.type)) {
      return res.status(403).json({ error: "You need a valid authorisation for " + asset.type });
    }
    if (!findings) {
      return res.status(400).json({ error: "Write what you found" });
    }
    const tools = checkTools(req.body?.toolIds);
    if (tools.error) {
      return res.status(400).json({ error: tools.error });
    }
    const now = Date.now();
    const next = now + plan.interval_days * DAY;
    transaction(() => {
      const record = db.prepare("INSERT INTO mx_pm_records (plan_id, findings, done_by, at, was_due_at) VALUES (?, ?, ?, ?, ?)").run(plan.id, findings, req.user.username, now, plan.next_due_at);
      recordTools(tools.ids, req.user.username, null, Number(record.lastInsertRowid));
      db.prepare("UPDATE mx_pm_plans SET last_done_at = ?, next_due_at = ? WHERE id = ?").run(now, next, plan.id);
    });
    res.json({ nextDue: next, late: plan.next_due_at < now });
  });

  // ---------- tools and calibration ----------
  app.get("/api/mx/tools", requireUser, (req, res) => {
    const now = Date.now();
    const rows = db.prepare("SELECT * FROM mx_tools ORDER BY status = 'Retired', cal_due_at").all();
    res.json(rows.map((tool) => ({ ...tool, usable: tool.status === "In service" && tool.cal_due_at > now, dueSoon: tool.cal_due_at > now && tool.cal_due_at < now + 30 * DAY })));
  });

  app.post("/api/admin/mx/tools", requireUser, admin, (req, res) => {
    const body = req.body ?? {};
    const tag = text(body.tag, 30).toUpperCase();
    const name = text(body.name, 120);
    const serial = text(body.serial, 40);
    const interval = positiveInteger(body.intervalDays);
    const dueDays = positiveInteger(body.calDueDays);
    if (!tag || !name || !serial || !stations.includes(body.station) || !interval || interval > 3650 || !dueDays || dueDays > 3650) {
      return res.status(400).json({ error: "Tag, name, serial, station, interval and days to next calibration are required" });
    }
    if (db.prepare("SELECT 1 FROM mx_tools WHERE tag = ?").get(tag)) {
      return res.status(409).json({ error: "That tool tag already exists" });
    }
    const done = db.prepare("INSERT INTO mx_tools (tag, name, serial, station, interval_days, cal_due_at) VALUES (?, ?, ?, ?, ?, ?)").run(tag, name, serial, body.station, interval, Date.now() + dueDays * DAY);
    res.status(201).json({ id: Number(done.lastInsertRowid) });
  });

  app.post("/api/mx/tools/:id/calibrate", requireUser, requireRole("storekeeper", "admin"), (req, res) => {
    const tool = db.prepare("SELECT * FROM mx_tools WHERE id = ?").get(positiveInteger(req.params.id) ?? 0);
    const certificate = text(req.body?.certificate, 60);
    if (!tool) {
      return res.status(404).json({ error: "Tool not found" });
    }
    if (!inStation(req, tool.station)) {
      return res.status(403).json({ error: "This tool belongs to station " + tool.station });
    }
    if (tool.status === "Retired") {
      return res.status(409).json({ error: "This tool is retired" });
    }
    if (!certificate) {
      return res.status(400).json({ error: "The calibration certificate number is required" });
    }
    const now = Date.now();
    const due = now + tool.interval_days * DAY;
    transaction(() => {
      db.prepare("INSERT INTO mx_calibrations (tool_id, certificate, actor, at, due_at) VALUES (?, ?, ?, ?, ?)").run(tool.id, certificate, req.user.fullName, now, due);
      db.prepare("UPDATE mx_tools SET cal_due_at = ?, status = 'In service' WHERE id = ?").run(due, tool.id);
    });
    res.json({ calDue: due });
  });

  // ---------- authorisations ----------
  app.get("/api/mx/authorizations", requireUser, (req, res) => {
    const mine = !["supervisor", "admin"].includes(req.user.role);
    const now = Date.now();
    const rows = db.prepare(`SELECT mx_authorizations.*, users.full_name, users.station FROM mx_authorizations JOIN users ON users.username = mx_authorizations.username
      ${mine ? "WHERE mx_authorizations.username = ?" : ""} ORDER BY revoked, expires_at`).all(...(mine ? [req.user.username] : []));
    res.json(rows.map((row) => ({ ...row, state: row.revoked ? "Revoked" : row.expires_at <= now ? "Expired" : row.expires_at < now + 30 * DAY ? "Expiring" : "Valid" })));
  });

  app.post("/api/admin/mx/authorizations", requireUser, admin, (req, res) => {
    const username = text(req.body?.username, 40);
    const scope = text(req.body?.scope, 60);
    const days = positiveInteger(req.body?.days);
    const user = db.prepare("SELECT * FROM users WHERE username = ? AND active = 1").get(username);
    const types = db.prepare("SELECT DISTINCT type FROM mx_assets").all().map((row) => row.type).concat(QA_SCOPE);
    if (!user || !types.includes(scope) || !days || days > 1825) {
      return res.status(400).json({ error: "Check the user, scope and days" });
    }
    if (scope === QA_SCOPE ? user.role !== "supervisor" : user.role !== "technician") {
      return res.status(400).json({ error: "Quality authorisation is for supervisors, equipment authorisation is for technicians" });
    }
    const now = Date.now();
    transaction(() => {
      db.prepare("UPDATE mx_authorizations SET revoked = 1 WHERE username = ? AND scope = ? AND revoked = 0").run(username, scope);
      db.prepare("INSERT INTO mx_authorizations (username, scope, expires_at, granted_by, granted_at) VALUES (?, ?, ?, ?, ?)").run(username, scope, now + days * DAY, req.user.fullName, now);
    });
    res.status(201).json({ ok: true });
  });

  app.post("/api/admin/mx/authorizations/:id/revoke", requireUser, admin, (req, res) => {
    const result = db.prepare("UPDATE mx_authorizations SET revoked = 1 WHERE id = ? AND revoked = 0").run(positiveInteger(req.params.id) ?? 0);
    if (result.changes === 0) {
      return res.status(404).json({ error: "Authorisation not found" });
    }
    res.json({ ok: true });
  });

  if (process.env.SEED_DEMO === "true") {
    seedDemo();
  }
}

// Fictional training data: generic customers and sites, no real organisation.
function seedDemo() {
  if (db.prepare("SELECT COUNT(*) AS total FROM mx_assets").get().total > 0 || !db.prepare("SELECT 1 FROM users WHERE username = 'tech'").get()) {
    return;
  }
  const now = Date.now();
  db.exec("BEGIN");
  try {
    const assets = [
      ["RDR-101", "Surveillance radar, main", "Surveillance radar", "Customer A", "Northern Air Base", "RUH", "SR-44120"],
      ["RDR-102", "Surveillance radar, backup", "Surveillance radar", "Customer A", "Northern Air Base", "RUH", "SR-44121"],
      ["GEN-201", "Diesel generator 500 kVA", "Generator", "Customer A", "Northern Air Base", "RUH", "DG-77031"],
      ["UPS-301", "UPS 120 kVA", "UPS", "Customer A", "Northern Air Base", "RUH", "UP-12009"],
      ["RDR-111", "Surveillance radar", "Surveillance radar", "Customer B", "Coastal Defence Site", "JED", "SR-44188"],
      ["GEN-211", "Diesel generator 250 kVA", "Generator", "Customer B", "Coastal Defence Site", "JED", "DG-77210"],
      ["TOW-401", "Aircraft tow tractor", "Ground support equipment", "Customer B", "Western Hangar", "JED", "TT-5531"],
      ["HTS-402", "Hydraulic test stand", "Ground support equipment", "Customer B", "Western Hangar", "JED", "HS-9102"],
      ["SIM-501", "Full motion simulator", "Simulator", "Customer C", "Training Academy", "DMM", "FM-0007"],
      ["GEN-221", "Diesel generator 500 kVA", "Generator", "Customer C", "Training Academy", "DMM", "DG-77302"],
      ["UPS-321", "UPS 60 kVA", "UPS", "Customer C", "Training Academy", "DMM", "UP-06033"],
      ["TOW-421", "Aircraft tow tractor", "Ground support equipment", "Customer C", "Eastern Apron", "DMM", "TT-5590"]
    ];
    const addAsset = db.prepare("INSERT INTO mx_assets (tag, name, type, customer, site, station, serial, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    const addLog = db.prepare("INSERT INTO mx_status_log (asset_id, status, note, actor, at) VALUES (?, ?, ?, ?, ?)");
    const ids = {};
    for (const a of assets) {
      const done = addAsset.run(...a, "Operational", now - 200 * DAY);
      ids[a[0]] = Number(done.lastInsertRowid);
      addLog.run(ids[a[0]], "Operational", "Registered", "System Administrator", now - 200 * DAY);
    }
    // past downtime inside the last 30 days, and three items not fully working now
    const history = [["RDR-111", "Down", 20, "Transmitter fault"], ["RDR-111", "Operational", 17, "Released"], ["GEN-211", "Down", 9, "Fuel pump failure"], ["GEN-211", "Operational", 8, "Released"],
      ["SIM-501", "Degraded", 12, "Motion axis noise"], ["SIM-501", "Operational", 10, "Released"], ["RDR-102", "Down", 2, "Receiver channel failure"], ["TOW-401", "Degraded", 1, "Brake wear"], ["UPS-321", "Down", 0.5, "Battery string alarm"]];
    for (const [tag, status, daysAgo, note] of history) {
      addLog.run(ids[tag], status, note, "Salem Al-Otaibi", now - daysAgo * DAY);
      db.prepare("UPDATE mx_assets SET status = ? WHERE id = ?").run(status, ids[tag]);
    }
    const addOrder = db.prepare(`INSERT INTO mx_work_orders (asset_id, kind, priority, fault, status, opened_by, opened_at, target_at, assigned_to, findings, action_taken, submitted_by, qa_by, closed_at, release_number)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    const addEvent = db.prepare("INSERT INTO mx_events (work_order_id, action, actor, at) VALUES (?, ?, ?, ?)");
    const orders = [
      ["RDR-111", "Field", "Critical", "Transmitter fault, no output power", "Closed", "tech2", 20, 18, "tech2", "Failed power module", "Replaced power module, tested output", "super2", 17.2],
      ["GEN-211", "Field", "High", "Fuel pump failure", "Closed", "tech2", 9, 6, "tech2", "Pump seized", "Replaced fuel pump and filter", "super2", 8.1],
      ["SIM-501", "Field", "High", "Motion axis noise", "Closed", "tech3", 12, 9, "tech3", "Worn actuator bearing", "Replaced bearing, recalibrated axis", "super", 9.5],
      ["HTS-402", "Workshop", "Routine", "Pressure gauge reads high", "Closed", "tech2", 40, 30, "tech2", "Gauge drift", "Replaced gauge", "super2", 25]
    ];
    for (const [tag, kind, priority, fault, status, by, openedAgo, , assigned, findings, action, qa, closedAgo] of orders) {
      const opened = now - openedAgo * DAY;
      const done = addOrder.run(ids[tag], kind, priority, fault, status, by, opened, opened + TARGET_HOURS[priority] * HOUR, assigned, findings, action, assigned, qa, now - closedAgo * DAY, null);
      const id = Number(done.lastInsertRowid);
      db.prepare("UPDATE mx_work_orders SET release_number = ? WHERE id = ?").run(releaseNumber(id), id);
      addEvent.run(id, "Opened: " + fault, by, opened);
      addEvent.run(id, "Released " + releaseNumber(id) + ": checked", qa, now - closedAgo * DAY);
    }
    const open = [
      ["RDR-102", "Field", "Critical", "Receiver channel failure", "In work", "tech", 2, "tech"],
      ["TOW-401", "Field", "Routine", "Brake wear", "Open", "tech2", 1, null],
      ["UPS-321", "Field", "High", "Battery string alarm", "Awaiting parts", "tech3", 0.5, "tech3"],
      ["GEN-201", "Workshop", "Routine", "Governor hunting at load", "Open", "tech", 0.2, null]
    ];
    for (const [tag, kind, priority, fault, status, by, openedAgo, assigned] of open) {
      const opened = now - openedAgo * DAY;
      const done = addOrder.run(ids[tag], kind, priority, fault, status, by, opened, opened + TARGET_HOURS[priority] * HOUR, assigned, null, null, null, null, null, null);
      addEvent.run(Number(done.lastInsertRowid), "Opened: " + fault, by, opened);
    }
    const addPlan = db.prepare("INSERT INTO mx_pm_plans (asset_id, task, interval_days, last_done_at, next_due_at) VALUES (?, ?, ?, ?, ?)");
    const plans = [["RDR-101", "Monthly radar performance check", 30, -3], ["RDR-102", "Monthly radar performance check", 30, 5], ["RDR-111", "Monthly radar performance check", 30, 12],
      ["GEN-201", "Generator 250 hour service", 90, -10], ["GEN-211", "Generator 250 hour service", 90, 40], ["GEN-221", "Generator 250 hour service", 90, 2],
      ["UPS-301", "UPS battery impedance test", 180, 60], ["UPS-321", "UPS battery impedance test", 180, -1], ["SIM-501", "Simulator motion system inspection", 60, 20],
      ["TOW-401", "Tow tractor brake and hitch inspection", 30, 6], ["TOW-421", "Tow tractor brake and hitch inspection", 30, -5], ["HTS-402", "Test stand fluid sample", 90, 30]];
    for (const [tag, task, interval, dueIn] of plans) {
      addPlan.run(ids[tag], task, interval, now + (dueIn - interval) * DAY, now + dueIn * DAY);
    }
    const addTool = db.prepare("INSERT INTO mx_tools (tag, name, serial, station, interval_days, cal_due_at) VALUES (?, ?, ?, ?, ?, ?)");
    const tools = [["TL-001", "Digital multimeter", "MM-1001", "RUH", 365, 120], ["TL-002", "RF power meter", "PM-2203", "RUH", 365, 18], ["TL-003", "Torque wrench 20-100 Nm", "TW-3301", "RUH", 180, -4],
      ["TL-011", "Digital multimeter", "MM-1102", "JED", 365, 200], ["TL-012", "Spectrum analyser", "SA-4410", "JED", 365, 90], ["TL-013", "Pressure gauge set", "PG-5502", "JED", 180, 25],
      ["TL-021", "Digital multimeter", "MM-1203", "DMM", 365, 300], ["TL-022", "Battery impedance tester", "BT-6620", "DMM", 365, 45]];
    for (const [tag, name, serial, station, interval, dueIn] of tools) {
      addTool.run(tag, name, serial, station, interval, now + dueIn * DAY);
    }
    const addAuth = db.prepare("INSERT INTO mx_authorizations (username, scope, expires_at, granted_by, granted_at) VALUES (?, ?, ?, 'System Administrator', ?)");
    const auths = [["tech", "Surveillance radar", 300], ["tech", "Generator", 200], ["tech", "UPS", 20], ["tech2", "Surveillance radar", 250], ["tech2", "Generator", 150],
      ["tech2", "Ground support equipment", 365], ["tech3", "Simulator", 180], ["tech3", "UPS", 365], ["tech3", "Generator", 12], ["tech3", "Ground support equipment", 90],
      ["super", "QA inspector", 365], ["super2", "QA inspector", 25]];
    for (const [username, scope, days] of auths) {
      addAuth.run(username, scope, now + days * DAY, now - 30 * DAY);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

module.exports = { install, availability };
